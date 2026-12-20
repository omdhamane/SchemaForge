using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using SandboxWorker.Domain;

namespace SandboxWorker.Application;

/// <summary>A start request as received, after the broker-level checks (feature 013).</summary>
public sealed record ApiSessionStart(
    Guid SessionId,
    string Script,
    string ScriptSha256,
    int LifetimeSeconds,
    int ScriptSeconds,
    int StatementTimeoutMs,
    ApiLimits Limits);

/// <summary>The session is ready with its tables, or why it isn't (a sanitized message).</summary>
public sealed record ApiStartResult(bool Ready, string? FailureMessage, IReadOnlyList<ApiTable> Tables)
{
    public static ApiStartResult Failed(string message) => new(false, message, []);
}

/// <summary>Rows of one statement, or PostgreSQL's error.</summary>
public sealed record ApiQueryResult(IReadOnlyList<string> Rows, DatabaseError? Error);

/// <summary>Runs one runner statement as the session's role (feature 013).</summary>
public interface IApiDatabase
{
    Task<ApiQueryResult> QueryAsync(RunDatabase session, ApiStatement statement, int statementTimeoutMs, CancellationToken cancellationToken);
}

/// <summary>
/// The worker's API sessions (feature 013, ADR-0017). A session is a run-style database and role
/// (<c>run_&lt;sessionId&gt;</c>) that holds the revision's schema and rows for at most its
/// lifetime. Its name stays in <see cref="RunsInFlight"/> while it lives, so the sweeper leaves it
/// alone and drops it once this process is gone. Calls of one session run one at a time (the role
/// has <c>CONNECTION LIMIT 1</c>). Sessions end on request, at expiry (this class's own clock,
/// whatever the orchestrator does) and when the worker stops.
/// </summary>
public sealed class ApiSessions(ISandboxDatabase database, IApiDatabase api, RunsInFlight inFlight, TimeProvider clock)
{
    /// <summary>Sessions one worker holds at most.</summary>
    public const int MaxSessions = 20;

    private readonly ConcurrentDictionary<Guid, Live> _sessions = new();

    /// <summary>Called when a session's teardown failed; the sweeper drops what's left.</summary>
    public Action<Guid, string>? TeardownFailed { get; init; }

    public int Count => _sessions.Count;

    public async Task<ApiStartResult> StartAsync(ApiSessionStart start, CancellationToken stopping)
    {
        ArgumentNullException.ThrowIfNull(start);
        if (!string.Equals(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(start.Script))), start.ScriptSha256, StringComparison.Ordinal))
        {
            return ApiStartResult.Failed("The script did not match the one generated for this session.");
        }

        if (_sessions.Count >= MaxSessions)
        {
            return ApiStartResult.Failed("The sandbox holds as many API sessions as it can. Try again in a few minutes.");
        }

        var run = RunDatabase.For(start.SessionId);
        if (!inFlight.TryAdd(run.Name))
        {
            return ApiStartResult.Failed("This session is already being started.");
        }

        var kept = false;
        try
        {
            if (!await database.ProvisionAsync(run, stopping).ConfigureAwait(false))
            {
                return ApiStartResult.Failed("This session is already being started.");
            }

            var sanitizer = new Sanitizer(run.Name);
            var execution = await database.ExecuteAsync(run, start.Script, new DeadlinePolicy(TimeSpan.FromSeconds(start.ScriptSeconds)), CancellationToken.None, stopping).ConfigureAwait(false);
            if (execution.Outcome != Outcome.Succeeded)
            {
                return ApiStartResult.Failed(FailureMessage(execution, sanitizer, start));
            }

            if (await database.SizeAsync(run, stopping).ConfigureAwait(false) > ExecuteRun.MaxDatabaseBytes)
            {
                return ApiStartResult.Failed("The script reached the sandbox's limit of 256 MB.");
            }

            var tables = ApiRunner.Catalog(Introspection.Order(await database.IntrospectAsync(run, stopping).ConfigureAwait(false)));
            var live = new Live(run, tables, clock.GetUtcNow().AddSeconds(start.LifetimeSeconds), start.StatementTimeoutMs, start.Limits, sanitizer);
            kept = _sessions.TryAdd(start.SessionId, live);
            return kept ? new ApiStartResult(true, null, tables) : ApiStartResult.Failed("This session is already being started.");
        }
        finally
        {
            if (!kept)
            {
                await TeardownAsync(start.SessionId, run.Name).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Answers one call, with the time the database part took.</summary>
    public async Task<(ApiAnswer Answer, long ElapsedMs)> CallAsync(Guid sessionId, ApiCall call, CancellationToken stopping)
    {
        ArgumentNullException.ThrowIfNull(call);
        if (!_sessions.TryGetValue(sessionId, out var live))
        {
            return (Ended(), 0);
        }

        if (clock.GetUtcNow() >= live.ExpiresAt)
        {
            await EndAsync(sessionId).ConfigureAwait(false);
            return (Ended(), 0);
        }

        var started = clock.GetTimestamp();
        var plan = ApiRunner.Plan(live.Tables, call, live.Limits);
        if (plan.Refusal is { } refusal)
        {
            return (refusal, Elapsed(started));
        }

        await live.Gate.WaitAsync(stopping).ConfigureAwait(false);
        try
        {
            if (!_sessions.ContainsKey(sessionId))
            {
                return (Ended(), 0);
            }

            var result = await api.QueryAsync(live.Run, plan.Statement!, live.StatementTimeoutMs, stopping).ConfigureAwait(false);
            var answer = result.Error is { } error
                ? ApiRunner.Error(error, live.Sanitizer)
                : ApiRunner.Answer(plan.Statement!, result.Rows, live.Limits);
            return (answer, Elapsed(started));
        }
        finally
        {
            live.Gate.Release();
        }
    }

    /// <summary>Ends a session now: drops its database and role. False when this worker doesn't hold it.</summary>
    public async Task<bool> EndAsync(Guid sessionId)
    {
        if (!_sessions.TryRemove(sessionId, out var live))
        {
            return false;
        }

        // Wait for a call in progress, so teardown doesn't race it.
        await live.Gate.WaitAsync(TimeSpan.FromSeconds(15)).ConfigureAwait(false);
        await TeardownAsync(sessionId, live.Run.Name).ConfigureAwait(false);
        return true;
    }

    /// <summary>Ends every session past its expiry; returns how many.</summary>
    public async Task<int> EndExpiredAsync()
    {
        var now = clock.GetUtcNow();
        var ended = 0;
        foreach (var (id, live) in _sessions)
        {
            if (now >= live.ExpiresAt && await EndAsync(id).ConfigureAwait(false))
            {
                ended++;
            }
        }

        return ended;
    }

    /// <summary>Ends every session (the worker is stopping).</summary>
    public async Task EndAllAsync()
    {
        foreach (var id in _sessions.Keys)
        {
            await EndAsync(id).ConfigureAwait(false);
        }
    }

    private async Task TeardownAsync(Guid sessionId, string name)
    {
        try
        {
            for (var attempt = 1; ; attempt++)
            {
                try
                {
                    await database.TeardownAsync(name, CancellationToken.None).ConfigureAwait(false);
                    return;
                }
                catch (Exception exception) when (exception is not OperationCanceledException)
                {
                    if (attempt == ExecuteRun.TeardownAttempts)
                    {
                        TeardownFailed?.Invoke(sessionId, exception.GetType().Name);
                        return;
                    }
                }
            }
        }
        finally
        {
            inFlight.Remove(name);
        }
    }

    private static string FailureMessage(ExecutionResult execution, Sanitizer sanitizer, ApiSessionStart start)
    {
        if (execution.Outcome == Outcome.TimedOut)
        {
            return $"The script reached its limit of {start.ScriptSeconds} seconds.";
        }

        if (execution.Error is { } error)
        {
            var entry = sanitizer.Error(error, start.Script, DateTimeOffset.UnixEpoch);
            return entry.Line is { } line ? $"The script failed at line {line}: {entry.Message}" : $"The script failed: {entry.Message}";
        }

        return execution.Failure is { } kind && Failures.LimitReached(kind, start.ScriptSeconds) is { } limit
            ? $"The script reached {limit}."
            : "The script failed.";
    }

    private long Elapsed(long started) => (long)clock.GetElapsedTime(started).TotalMilliseconds;

    private static ApiAnswer Ended() => ApiRunner.Answer(410, "API_SESSION_ENDED", "This API session has ended. Start a new one.");

    private sealed record Live(RunDatabase Run, IReadOnlyList<ApiTable> Tables, DateTimeOffset ExpiresAt, int StatementTimeoutMs, ApiLimits Limits, Sanitizer Sanitizer)
    {
        public SemaphoreSlim Gate { get; } = new(1, 1);
    }
}
