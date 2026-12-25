using System.Text.Json;
using System.Text.Json.Serialization;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;
using StackExchange.Redis;

namespace SandboxOrchestrator.Infrastructure.Store;

/// <summary>
/// Worksheet sessions, their quotas and the per-worker query budget in Redis (feature 018). Every
/// key has a TTL. Each limit is a sorted set checked and updated by one Lua script, so concurrent
/// requests reserve exactly as many as the limits allow, and a refusal counts nothing. Entries of
/// running queries are scored by their deadline, so an orchestrator that crashes mid-query can't
/// leak a slot: the next reservation drops entries past their deadline.
/// </summary>
public sealed class RedisWorksheetStore(IConnectionMultiplexer redis) : IWorksheetStore
{
    public const string DueKey = "sbx:ws:due";

    private const long HourMs = 3_600_000;

    /// <summary>KEYS: active, started. ARGV: id, now ms, active limit, hourly limit, active-until ms.</summary>
    private const string ReserveSession = """
        redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[2])
        if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 'active' end
        redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', tonumber(ARGV[2]) - 3600000)
        if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[4]) then
          local oldest = redis.call('ZRANGE', KEYS[2], 0, 0, 'WITHSCORES')
          return 'hourly ' .. math.ceil((tonumber(oldest[2]) + 3600000 - tonumber(ARGV[2])) / 1000)
        end
        redis.call('ZADD', KEYS[1], ARGV[5], ARGV[1])
        redis.call('PEXPIRE', KEYS[1], 3600000)
        redis.call('ZADD', KEYS[2], ARGV[2], ARGV[1])
        redis.call('PEXPIRE', KEYS[2], 3600000)
        return 'ok'
        """;

    /// <summary>
    /// KEYS: the user's queries (hour), the user's running queries, the worker's running queries.
    /// ARGV: id, now ms, hourly limit, per-user limit, per-worker limit, deadline ms.
    /// </summary>
    private const string ReserveQuery = """
        local now = tonumber(ARGV[2])
        redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - 3600000)
        redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now)
        redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', now)
        if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
          local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
          return 'queries ' .. math.ceil((tonumber(oldest[2]) + 3600000 - now) / 1000)
        end
        if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[4]) then return 'busy' end
        if redis.call('ZCARD', KEYS[3]) >= tonumber(ARGV[5]) then return 'capacity' end
        redis.call('ZADD', KEYS[1], now, ARGV[1])
        redis.call('PEXPIRE', KEYS[1], 3600000)
        redis.call('ZADD', KEYS[2], ARGV[6], ARGV[1])
        redis.call('PEXPIRE', KEYS[2], 120000)
        redis.call('ZADD', KEYS[3], ARGV[6], ARGV[1])
        redis.call('PEXPIRE', KEYS[3], 120000)
        return 'ok'
        """;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private IDatabase Db => redis.GetDatabase();

    public static string SessionKey(Guid id) => $"sbx:ws:session:{id}";

    public static string ActiveKey(OwnerId owner) => $"sbx:ws:user:{owner.Value}:active";

    public static string StartedKey(OwnerId owner) => $"sbx:ws:user:{owner.Value}:started";

    public static string QueriesKey(OwnerId owner) => $"sbx:ws:user:{owner.Value}:queries";

    public static string RunningKey(OwnerId owner) => $"sbx:ws:user:{owner.Value}:running";

    public static string WorkerRunningKey(string workerId) => $"sbx:ws:worker:{workerId}:running";

    public async Task<WorksheetQuotaDecision> ReserveSessionAsync(OwnerId owner, Guid sessionId, DateTimeOffset now, WorksheetLimits limits, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(limits);
        var nowMs = now.ToUnixTimeMilliseconds();
        var until = nowMs + (long)(limits.Lifetime + limits.StartWait).TotalMilliseconds;
        var answer = await Db.ScriptEvaluateAsync(
            ReserveSession,
            [ActiveKey(owner), StartedKey(owner)],
            [sessionId.ToString(), nowMs, limits.ActivePerUser, limits.SessionsPerHour, until]).ConfigureAwait(false);
        return WorksheetQuotaDecision.Parse(answer.ToString());
    }

    public async Task UnreserveSessionAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken)
    {
        var batch = Db.CreateBatch();
        var active = batch.SortedSetRemoveAsync(ActiveKey(owner), sessionId.ToString());
        var started = batch.SortedSetRemoveAsync(StartedKey(owner), sessionId.ToString());
        batch.Execute();
        await Task.WhenAll(active, started).ConfigureAwait(false);
    }

    public async Task ReleaseSessionAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken) =>
        await Db.SortedSetRemoveAsync(ActiveKey(owner), sessionId.ToString()).ConfigureAwait(false);

    public async Task<WorksheetQuotaDecision> ReserveQueryAsync(OwnerId owner, string workerId, Guid queryId, DateTimeOffset now, WorksheetLimits limits, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(limits);
        var nowMs = now.ToUnixTimeMilliseconds();
        var deadline = nowMs + (long)limits.QueryWait.TotalMilliseconds;
        var answer = await Db.ScriptEvaluateAsync(
            ReserveQuery,
            [QueriesKey(owner), RunningKey(owner), WorkerRunningKey(workerId)],
            [queryId.ToString(), nowMs, limits.QueriesPerHour, limits.ConcurrentPerUser, limits.ConcurrentPerWorker, deadline]).ConfigureAwait(false);
        return WorksheetQuotaDecision.Parse(answer.ToString());
    }

    public async Task ReleaseQueryAsync(OwnerId owner, string workerId, Guid queryId, bool uncount, CancellationToken cancellationToken)
    {
        var id = queryId.ToString();
        var batch = Db.CreateBatch();
        var tasks = new List<Task>
        {
            batch.SortedSetRemoveAsync(RunningKey(owner), id),
            batch.SortedSetRemoveAsync(WorkerRunningKey(workerId), id),
        };
        if (uncount)
        {
            tasks.Add(batch.SortedSetRemoveAsync(QueriesKey(owner), id));
        }

        batch.Execute();
        await Task.WhenAll(tasks).ConfigureAwait(false);
    }

    public async Task SaveAsync(WorksheetSession session, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        var ttl = session.ExpiresAt.AddMilliseconds(HourMs) - DateTimeOffset.UtcNow;
        var batch = Db.CreateTransaction();
        _ = batch.StringSetAsync(SessionKey(session.Id), Serialize(session), ttl > TimeSpan.FromMinutes(1) ? ttl : TimeSpan.FromMinutes(1));
        _ = session.EndedAt is null
            ? batch.SortedSetAddAsync(DueKey, session.Id.ToString(), session.ExpiresAt.ToUnixTimeMilliseconds())
            : batch.SortedSetRemoveAsync(DueKey, session.Id.ToString());
        if (!await batch.ExecuteAsync().ConfigureAwait(false))
        {
            throw new InvalidOperationException("The worksheet session could not be stored.");
        }
    }

    public async Task<WorksheetSession?> GetAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var value = await Db.StringGetAsync(SessionKey(sessionId)).ConfigureAwait(false);
        return value.IsNull ? null : Deserialize(value.ToString());
    }

    public async Task<IReadOnlyList<Guid>> ActiveAsync(OwnerId owner, CancellationToken cancellationToken)
    {
        var members = await Db.SortedSetRangeByRankAsync(ActiveKey(owner)).ConfigureAwait(false);
        return [.. members.Select(m => Guid.TryParse(m.ToString(), out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty)];
    }

    public async Task<IReadOnlyList<Guid>> DueAsync(DateTimeOffset now, int max, CancellationToken cancellationToken)
    {
        var members = await Db.SortedSetRangeByScoreAsync(DueKey, double.NegativeInfinity, now.ToUnixTimeMilliseconds(), take: max).ConfigureAwait(false);
        return [.. members.Select(m => Guid.TryParse(m.ToString(), out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty)];
    }

    /// <summary>The stored form (camelCase JSON); public for tests.</summary>
    public static string Serialize(WorksheetSession session)
    {
        ArgumentNullException.ThrowIfNull(session);
        return JsonSerializer.Serialize(
            new Stored(session.Id, session.Owner.Value, session.ProjectId, session.Revision, session.WorkerId, session.CreatedAt, session.ExpiresAt, session.EndedAt, session.EndReason is { } reason ? ApiEndReasons.Name(reason) : null, session.Tables),
            Json);
    }

    public static WorksheetSession Deserialize(string json)
    {
        var stored = JsonSerializer.Deserialize<Stored>(json, Json) ?? throw new InvalidOperationException("Empty session.");
        var owner = OwnerId.FromVerifiedSubject(stored.Owner.ToString()) ?? throw new InvalidOperationException("A stored session has no owner.");
        return new WorksheetSession(stored.Id, owner, stored.ProjectId, stored.Revision, stored.WorkerId, stored.CreatedAt, stored.ExpiresAt, stored.EndedAt, ApiEndReasons.Parse(stored.EndReason), stored.Tables);
    }

    private sealed record Stored(Guid Id, Guid Owner, Guid ProjectId, int Revision, string WorkerId, DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, DateTimeOffset? EndedAt, string? EndReason, IReadOnlyList<WorksheetTableInfo> Tables);
}
