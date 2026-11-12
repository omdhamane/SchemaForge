using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;
using StackExchange.Redis;

namespace SandboxOrchestrator.Infrastructure.Store;

/// <summary>
/// Runs in Redis (data-model.md §5; research R7, ADR-0013). Every key has a TTL, so expiry needs no
/// sweeper (FR-024, SC-008): 1 h while a run is unfinished, then the retention period after it
/// finished. A tombstone with the owner lives 7 days, so the owner of an expired run hears
/// "expired" and anyone else "not found". Status changes go through a Lua compare-and-set.
/// </summary>
public sealed class RedisRunStore(IConnectionMultiplexer redis, TimeProvider clock) : IRunStore
{
    public static readonly TimeSpan TombstoneTtl = TimeSpan.FromDays(7);
    public static readonly TimeSpan ProjectIndexTtl = TimeSpan.FromHours(25);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private static readonly Lazy<string> ApplyTransition = new(() => Resource("apply_transition.lua"));

    private IDatabase Db => redis.GetDatabase();

    public static string RunKey(Guid id) => $"sbx:run:{id}";

    private static string ScriptKey(Guid id) => $"sbx:run:{id}:script";
    private static string WarningsKey(Guid id) => $"sbx:run:{id}:warnings";
    private static string LogKey(Guid id) => $"sbx:run:{id}:log";
    private static string ResultKey(Guid id) => $"sbx:run:{id}:result";
    private static string TombKey(Guid id) => $"sbx:tomb:{id}";
    private static string ProjectKey(OwnerId owner, Guid projectId) => $"sbx:project:{owner.Value}:{projectId}";

    public async Task CreateAsync(Run run, string script, string warningsJson, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(run);
        var ttl = TtlOf(run);
        var batch = Db.CreateTransaction();
        _ = batch.StringSetAsync(RunKey(run.Id), Serialize(run), ttl);
        _ = batch.StringSetAsync(ScriptKey(run.Id), script, ttl);
        _ = batch.StringSetAsync(WarningsKey(run.Id), warningsJson, ttl);
        _ = batch.StringSetAsync(TombKey(run.Id), run.Owner.Value.ToString(), TombstoneTtl);
        _ = batch.SortedSetAddAsync(ProjectKey(run.Owner, run.ProjectId), run.Id.ToString(), run.QueuedAt.ToUnixTimeMilliseconds());
        _ = batch.KeyExpireAsync(ProjectKey(run.Owner, run.ProjectId), ProjectIndexTtl);
        if (!await batch.ExecuteAsync().ConfigureAwait(false))
        {
            throw new InvalidOperationException("The run could not be stored.");
        }
    }

    public async Task<StoredRun?> GetAsync(Guid runId, CancellationToken cancellationToken)
    {
        var values = await Db.StringGetAsync([RunKey(runId), WarningsKey(runId)]).ConfigureAwait(false);
        return values[0].IsNull ? null : new StoredRun(Deserialize(values[0]!), values[1].IsNull ? "[]" : values[1].ToString());
    }

    public async Task<string?> GetScriptAsync(Guid runId, CancellationToken cancellationToken)
    {
        var value = await Db.StringGetAsync(ScriptKey(runId)).ConfigureAwait(false);
        return value.IsNull ? null : value.ToString();
    }

    public async Task<(string? LogJson, string? ResultJson)> GetOutputAsync(Guid runId, CancellationToken cancellationToken)
    {
        var values = await Db.StringGetAsync([LogKey(runId), ResultKey(runId)]).ConfigureAwait(false);
        return (values[0].IsNull ? null : values[0].ToString(), values[1].IsNull ? null : values[1].ToString());
    }

    public async Task<bool> TryUpdateAsync(Run expected, Run replacement, string? logJson, string? resultJson, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(expected);
        ArgumentNullException.ThrowIfNull(replacement);
        var id = expected.Id;
        var result = await Db.ScriptEvaluateAsync(
            ApplyTransition.Value,
            [RunKey(id), ScriptKey(id), WarningsKey(id), LogKey(id), ResultKey(id)],
            [Serialize(expected), Serialize(replacement), (long)TtlOf(replacement).TotalMilliseconds, logJson ?? string.Empty, resultJson ?? string.Empty]).ConfigureAwait(false);
        return (long)result == 1;
    }

    public async Task<Guid?> TombstoneOwnerAsync(Guid runId, CancellationToken cancellationToken)
    {
        var value = await Db.StringGetAsync(TombKey(runId)).ConfigureAwait(false);
        return Guid.TryParse(value.ToString(), out var owner) ? owner : null;
    }

    public async Task<IReadOnlyList<StoredRun>> ListAsync(OwnerId owner, Guid projectId, int limit, CancellationToken cancellationToken)
    {
        var key = ProjectKey(owner, projectId);
        var ids = await Db.SortedSetRangeByRankAsync(key, 0, -1, Order.Descending).ConfigureAwait(false);
        var runs = new List<StoredRun>();
        var expired = new List<RedisValue>();
        foreach (var id in ids)
        {
            var stored = Guid.TryParse(id.ToString(), out var runId) ? await GetAsync(runId, cancellationToken).ConfigureAwait(false) : null;
            if (stored is null || stored.Run.Owner != owner || stored.Run.ProjectId != projectId)
            {
                expired.Add(id);
                continue;
            }

            if (runs.Count < limit)
            {
                runs.Add(stored);
            }
        }

        if (expired.Count > 0)
        {
            await Db.SortedSetRemoveAsync(key, [.. expired]).ConfigureAwait(false);
        }

        return runs;
    }

    public async Task DeleteAsync(Run run, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(run);
        await Db.KeyDeleteAsync([RunKey(run.Id), ScriptKey(run.Id), WarningsKey(run.Id), LogKey(run.Id), ResultKey(run.Id), TombKey(run.Id)]).ConfigureAwait(false);
        await Db.SortedSetRemoveAsync(ProjectKey(run.Owner, run.ProjectId), run.Id.ToString()).ConfigureAwait(false);
    }

    /// <summary>Redis answers PING (readiness).</summary>
    public async Task<bool> PingAsync()
    {
        try
        {
            await Db.PingAsync().ConfigureAwait(false);
            return true;
        }
        catch (RedisException)
        {
            return false;
        }
    }

    private TimeSpan TtlOf(Run run)
    {
        var ttl = run.ExpiresAt - clock.GetUtcNow();
        return ttl > TimeSpan.FromSeconds(1) ? ttl : TimeSpan.FromSeconds(1);
    }

    private static string Serialize(Run run) => JsonSerializer.Serialize(RunRecord.From(run), Json);

    private static Run Deserialize(string json) => JsonSerializer.Deserialize<RunRecord>(json, Json)!.ToRun();

    private static string Resource(string name)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream($"SandboxOrchestrator.Infrastructure.Store.{name}")
            ?? throw new InvalidOperationException($"Missing embedded resource {name}.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    /// <summary>The stored shape of a run (field order is fixed, so equal runs serialize equally for the compare-and-set).</summary>
    private sealed record RunRecord(
        Guid Id,
        Guid Owner,
        Guid ProjectId,
        int Revision,
        string Status,
        string? FailureCode,
        string? LimitReached,
        string ScriptSha256,
        long ScriptBytes,
        string CorrelationId,
        string QueuedAt,
        string? StartedAt,
        string? FinishedAt,
        string ExpiresAt)
    {
        public static RunRecord From(Run run) => new(
            run.Id,
            run.Owner.Value,
            run.ProjectId,
            run.Revision,
            RunStatuses.Name(run.Status),
            run.FailureCode is { } code ? FailureCodes.Name(code) : null,
            run.LimitReached,
            run.ScriptSha256,
            run.ScriptBytes,
            run.CorrelationId,
            Time(run.QueuedAt),
            run.StartedAt is { } started ? Time(started) : null,
            run.FinishedAt is { } finished ? Time(finished) : null,
            Time(run.ExpiresAt));

        public Run ToRun()
        {
            var created = Run.Create(Id, OwnerId.FromVerifiedSubject(Owner.ToString())!.Value, ProjectId, Revision, ScriptSha256, ScriptBytes, CorrelationId, Parse(QueuedAt));
            return created with
            {
                Status = RunStatuses.Parse(Status) ?? throw new InvalidOperationException("Unknown stored status."),
                FailureCode = Domain.FailureCodes.Parse(FailureCode),
                LimitReached = LimitReached,
                StartedAt = StartedAt is null ? null : Parse(StartedAt),
                FinishedAt = FinishedAt is null ? null : Parse(FinishedAt),
                ExpiresAt = Parse(ExpiresAt),
            };
        }

        private static string Time(DateTimeOffset value) => value.UtcDateTime.ToString("O", CultureInfo.InvariantCulture);

        private static DateTimeOffset Parse(string value) => DateTimeOffset.Parse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind);
    }
}
