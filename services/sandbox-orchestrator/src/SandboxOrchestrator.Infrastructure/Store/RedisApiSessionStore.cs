using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;
using StackExchange.Redis;

namespace SandboxOrchestrator.Infrastructure.Store;

/// <summary>
/// API sessions and their quotas in Redis (feature 013). Every key has a TTL. A session stays
/// readable for an hour after its expiry, so late requests hear "ended" rather than "not found".
/// The active and hourly limits are sorted sets checked and updated by one Lua script, so
/// concurrent starts of one user reserve exactly as many sessions as the limits allow. Requests
/// are counted in fixed one-minute windows.
/// </summary>
public sealed class RedisApiSessionStore(IConnectionMultiplexer redis) : IApiSessionStore
{
    public const string DueKey = "sbx:api:due";

    private const long HourMs = 3_600_000;

    /// <summary>KEYS: active, started. ARGV: id, now ms, active limit, hourly limit, active-until ms.</summary>
    private const string Reserve = """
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

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private IDatabase Db => redis.GetDatabase();

    public static string SessionKey(Guid id) => $"sbx:api:session:{id}";

    public static string ActiveKey(OwnerId owner) => $"sbx:api:user:{owner.Value}:active";

    public static string StartedKey(OwnerId owner) => $"sbx:api:user:{owner.Value}:started";

    public static string RequestsKey(OwnerId owner, long minute) => $"sbx:api:user:{owner.Value}:requests:{minute.ToString(CultureInfo.InvariantCulture)}";

    public async Task<ApiQuotaDecision> ReserveAsync(OwnerId owner, Guid sessionId, DateTimeOffset now, ApiSessionLimits limits, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(limits);
        var nowMs = now.ToUnixTimeMilliseconds();
        // Active until the session can no longer exist: its lifetime plus the start's wait.
        var until = nowMs + (long)(limits.Lifetime + limits.StartWait).TotalMilliseconds;
        var answer = await Db.ScriptEvaluateAsync(
            Reserve,
            [ActiveKey(owner), StartedKey(owner)],
            [sessionId.ToString(), nowMs, limits.ActivePerUser, limits.SessionsPerHour, until]).ConfigureAwait(false);
        return ApiQuotaDecision.Parse(answer.ToString());
    }

    public async Task UnreserveAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken)
    {
        var batch = Db.CreateBatch();
        var active = batch.SortedSetRemoveAsync(ActiveKey(owner), sessionId.ToString());
        var started = batch.SortedSetRemoveAsync(StartedKey(owner), sessionId.ToString());
        batch.Execute();
        await Task.WhenAll(active, started).ConfigureAwait(false);
    }

    public async Task ReleaseAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken) =>
        await Db.SortedSetRemoveAsync(ActiveKey(owner), sessionId.ToString()).ConfigureAwait(false);

    public async Task<ApiQuotaDecision> CountRequestAsync(OwnerId owner, DateTimeOffset now, ApiSessionLimits limits, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(limits);
        var seconds = now.ToUnixTimeSeconds();
        var key = RequestsKey(owner, seconds / 60);
        var count = await Db.StringIncrementAsync(key).ConfigureAwait(false);
        if (count == 1)
        {
            await Db.KeyExpireAsync(key, TimeSpan.FromSeconds(120)).ConfigureAwait(false);
        }

        return count <= limits.RequestsPerMinute
            ? ApiQuotaDecision.Allowed
            : new ApiQuotaDecision(ApiQuotaOutcome.Requests, (int)Math.Max(1, 60 - (seconds % 60)));
    }

    public async Task SaveAsync(ApiSession session, CancellationToken cancellationToken)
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
            throw new InvalidOperationException("The API session could not be stored.");
        }
    }

    public async Task<ApiSession?> GetAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var value = await Db.StringGetAsync(SessionKey(sessionId)).ConfigureAwait(false);
        return value.IsNull ? null : Deserialize(value.ToString());
    }

    public async Task<IReadOnlyList<Guid>> ActiveAsync(OwnerId owner, CancellationToken cancellationToken)
    {
        var members = await Db.SortedSetRangeByRankAsync(ActiveKey(owner)).ConfigureAwait(false);
        return members.Select(m => Guid.TryParse(m.ToString(), out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty).ToList();
    }

    public async Task<IReadOnlyList<Guid>> DueAsync(DateTimeOffset now, int max, CancellationToken cancellationToken)
    {
        var members = await Db.SortedSetRangeByScoreAsync(DueKey, double.NegativeInfinity, now.ToUnixTimeMilliseconds(), take: max).ConfigureAwait(false);
        var due = new List<Guid>(members.Length);
        foreach (var member in members)
        {
            if (Guid.TryParse(member.ToString(), out var id))
            {
                due.Add(id);
            }
        }

        // A due entry whose session key has expired has nothing left to end.
        return due;
    }

    /// <summary>The stored form (camelCase JSON); public for tests.</summary>
    public static string Serialize(ApiSession session)
    {
        ArgumentNullException.ThrowIfNull(session);
        return JsonSerializer.Serialize(
            new Stored(session.Id, session.Owner.Value, session.ProjectId, session.Revision, session.WorkerId, session.CreatedAt, session.ExpiresAt, session.EndedAt, session.EndReason is { } reason ? ApiEndReasons.Name(reason) : null, session.Tables),
            Json);
    }

    public static ApiSession Deserialize(string json)
    {
        var stored = JsonSerializer.Deserialize<Stored>(json, Json) ?? throw new InvalidOperationException("Empty session.");
        var owner = OwnerId.FromVerifiedSubject(stored.Owner.ToString()) ?? throw new InvalidOperationException("A stored session has no owner.");
        return new ApiSession(stored.Id, owner, stored.ProjectId, stored.Revision, stored.WorkerId, stored.CreatedAt, stored.ExpiresAt, stored.EndedAt, ApiEndReasons.Parse(stored.EndReason), stored.Tables);
    }

    private sealed record Stored(Guid Id, Guid Owner, Guid ProjectId, int Revision, string WorkerId, DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, DateTimeOffset? EndedAt, string? EndReason, IReadOnlyList<ApiTableInfo> Tables);
}
