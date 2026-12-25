using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using SandboxWorker.Domain;

namespace SandboxWorker.Application;

/// <summary>A worksheet start request as received, after the broker-level checks (feature 018).</summary>
public sealed record WorksheetSessionStart(
    Guid SessionId,
    string Script,
    string ScriptSha256,
    int LifetimeSeconds,
    int ScriptSeconds,
    WorksheetLimits Limits);

/// <summary>The session is ready with its tables, or why it isn't (a sanitized message).</summary>
public sealed record WorksheetStartResult(bool Ready, string? FailureMessage, IReadOnlyList<WorksheetTableInfo> Tables)
{
    public static WorksheetStartResult Failed(string message) => new(false, message, []);
}

/// <summary>
/// A worksheet session's read-only role, <c>ro_&lt;session ID without dashes&gt;</c> (ADR-0018
/// decision 3), named by the worker and never by a message.
/// </summary>
public sealed record WorksheetReader(string Name, string Password)
{
    public static string NameFor(Guid sessionId) => "ro_" + sessionId.ToString("N");

    public static WorksheetReader For(Guid sessionId) =>
        new(NameFor(sessionId), Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_'));
}

/// <summary>The worksheet's database operations (feature 018, ADR-0018).</summary>
public interface IWorksheetDatabase
{
    /// <summary>Like <see cref="ISandboxDatabase.ProvisionAsync"/>, with the database cloned from <c>sf_worksheet_template</c>.</summary>
    Task<bool> ProvisionWorksheetAsync(RunDatabase run, CancellationToken cancellationToken);

    /// <summary>Creates the read-only role with its defaults and CONNECT on its own database; then SELECT on the session's tables.</summary>
    Task CreateReaderAsync(RunDatabase run, WorksheetReader reader, WorksheetLimits limits, CancellationToken cancellationToken);

    /// <summary>
    /// Runs one query as the read-only role: <c>BEGIN READ ONLY</c>, the <c>SET LOCAL</c>s, one
    /// prepared cursor, fetches up to the caps, <c>ROLLBACK</c>; the watchdog stops it at the time
    /// limit, and <paramref name="cancel"/> stops it the same way.
    /// </summary>
    Task<WorksheetOutcome> QueryAsync(RunDatabase run, WorksheetReader reader, string sql, WorksheetLimits limits, Sanitizer sanitizer, CancellationToken cancel, CancellationToken stopping);
}

/// <summary>
/// The worker's worksheet sessions (feature 018, ADR-0018). Like an API session (feature 013) a
/// session is a run-style database (<c>run_&lt;id&gt;</c>, with its owner role) that lives at most
/// its lifetime, and whose name stays in <see cref="RunsInFlight"/> meanwhile. In addition it has
/// a read-only role <c>ro_&lt;id&gt;</c> that runs the user's queries. Queries of one session run
/// at most <see cref="WorksheetLimits.ConcurrentPerUser"/> at once, and the worker runs at most
/// <see cref="PerWorker"/> worksheet queries at once (temp files share sandbox-db's tmpfs); a
/// query beyond that is refused at once, never queued.
/// </summary>
public sealed class WorksheetSessions(ISandboxDatabase database, IWorksheetDatabase worksheet, RunsInFlight inFlight, TimeProvider clock, int perWorker = 4)
{
    /// <summary>Worksheet sessions one worker holds at most (they share the API sessions' room).</summary>
    public const int MaxSessions = 20;

    private readonly ConcurrentDictionary<Guid, Live> _sessions = new();
    private int _running;

    /// <summary>The per-worker budget of concurrent worksheet queries (FR-031).</summary>
    public int PerWorker { get; } = perWorker > 0 ? perWorker : throw new ArgumentOutOfRangeException(nameof(perWorker));

    /// <summary>Called when a session's teardown failed; the sweeper drops what's left.</summary>
    public Action<Guid, string>? TeardownFailed { get; init; }

    public int Count => _sessions.Count;

    public int Running => Volatile.Read(ref _running);

    public async Task<WorksheetStartResult> StartAsync(WorksheetSessionStart start, CancellationToken stopping)
    {
        ArgumentNullException.ThrowIfNull(start);
        if (!string.Equals(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(start.Script))), start.ScriptSha256, StringComparison.Ordinal))
        {
            return WorksheetStartResult.Failed("The script did not match the one generated for this session.");
        }

        if (_sessions.Count >= MaxSessions)
        {
            return WorksheetStartResult.Failed("The sandbox holds as many worksheet sessions as it can. Try again in a few minutes.");
        }

        var run = RunDatabase.For(start.SessionId);
        if (!inFlight.TryAdd(run.Name))
        {
            return WorksheetStartResult.Failed("This session is already being started.");
        }

        var kept = false;
        try
        {
            if (!await worksheet.ProvisionWorksheetAsync(run, stopping).ConfigureAwait(false))
            {
                return WorksheetStartResult.Failed("This session is already being started.");
            }

            var sanitizer = new Sanitizer(run.Name);
            var execution = await database.ExecuteAsync(run, start.Script, new DeadlinePolicy(TimeSpan.FromSeconds(start.ScriptSeconds)), CancellationToken.None, stopping).ConfigureAwait(false);
            if (execution.Outcome != Outcome.Succeeded)
            {
                return WorksheetStartResult.Failed(FailureMessage(execution, sanitizer, start));
            }

            if (await database.SizeAsync(run, stopping).ConfigureAwait(false) > ExecuteRun.MaxDatabaseBytes)
            {
                return WorksheetStartResult.Failed("The script reached the sandbox's limit of 256 MB.");
            }

            var reader = WorksheetReader.For(start.SessionId);
            await worksheet.CreateReaderAsync(run, reader, start.Limits, stopping).ConfigureAwait(false);
            var tables = Tables(await database.IntrospectAsync(run, stopping).ConfigureAwait(false));
            var live = new Live(run, reader, tables, clock.GetUtcNow().AddSeconds(start.LifetimeSeconds), start.Limits, sanitizer);
            kept = _sessions.TryAdd(start.SessionId, live);
            return kept ? new WorksheetStartResult(true, null, tables) : WorksheetStartResult.Failed("This session is already being started.");
        }
        finally
        {
            if (!kept)
            {
                await TeardownAsync(start.SessionId, run.Name).ConfigureAwait(false);
            }
        }
    }

    /// <summary>The session's tables in schema public, ordered by name (what the gate and completion see).</summary>
    public static IReadOnlyList<WorksheetTableInfo> Tables(IReadOnlyList<IntrospectedTable> tables)
    {
        ArgumentNullException.ThrowIfNull(tables);
        return [.. tables
            .Where(t => string.Equals(t.Schema, "public", StringComparison.Ordinal))
            .OrderBy(t => t.Name, StringComparer.Ordinal)
            .Select(t => new WorksheetTableInfo(t.Name, [.. t.Columns.OrderBy(c => c.Position).Select(c => new WorksheetColumnInfo(c.Name, c.Type))]))];
    }

    /// <summary>Runs one gated query (FR-020 – FR-025). Never throws for database errors.</summary>
    public async Task<WorksheetOutcome> QueryAsync(Guid sessionId, Guid queryId, string sql, CancellationToken stopping)
    {
        ArgumentNullException.ThrowIfNull(sql);
        if (!_sessions.TryGetValue(sessionId, out var live) || clock.GetUtcNow() >= live.ExpiresAt)
        {
            if (live is not null)
            {
                await EndAsync(sessionId).ConfigureAwait(false);
            }

            return Refused(WorksheetRunner.Ended, "This worksheet session has ended. Start a new one.");
        }

        if (Interlocked.Increment(ref _running) > PerWorker)
        {
            Interlocked.Decrement(ref _running);
            return Refused(WorksheetRunner.Capacity, "The sandbox is running as many worksheet queries as it can. Try again in a moment.");
        }

        try
        {
            using var cancel = new CancellationTokenSource();
            lock (live.Running)
            {
                if (live.Ended)
                {
                    return Refused(WorksheetRunner.Ended, "This worksheet session has ended. Start a new one.");
                }

                if (live.Running.Count >= live.Limits.ConcurrentPerUser || !live.Running.TryAdd(queryId, cancel))
                {
                    return Refused(WorksheetRunner.Busy, "Too many queries are running in this session. Wait for one to finish.");
                }
            }

            try
            {
                var outcome = await worksheet.QueryAsync(live.Run, live.Reader, sql, live.Limits, live.Sanitizer, cancel.Token, stopping).ConfigureAwait(false);
                return live.Ended && outcome.Failure is not null
                    ? Refused(WorksheetRunner.Ended, "This worksheet session has ended. Start a new one.")
                    : outcome;
            }
            finally
            {
                lock (live.Running)
                {
                    live.Running.Remove(queryId);
                }
            }
        }
        finally
        {
            Interlocked.Decrement(ref _running);
        }
    }

    /// <summary>Cancels a running query; false when this worker isn't running it.</summary>
    public bool Cancel(Guid sessionId, Guid queryId)
    {
        if (!_sessions.TryGetValue(sessionId, out var live))
        {
            return false;
        }

        CancellationTokenSource? running;
        lock (live.Running)
        {
            live.Running.TryGetValue(queryId, out running);
        }

        if (running is null)
        {
            return false;
        }

        try
        {
            running.Cancel();
        }
        catch (ObjectDisposedException)
        {
            return false; // finished meanwhile
        }

        return true;
    }

    /// <summary>Ends a session now: stops its queries, drops its database and both roles.</summary>
    public async Task<bool> EndAsync(Guid sessionId)
    {
        if (!_sessions.TryRemove(sessionId, out var live))
        {
            return false;
        }

        lock (live.Running)
        {
            live.Ended = true;
            foreach (var running in live.Running.Values)
            {
                try
                {
                    running.Cancel();
                }
                catch (ObjectDisposedException)
                {
                    // Finished meanwhile.
                }
            }
        }

        // Teardown terminates whatever is still connected, then drops both roles and the database.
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

    private static WorksheetOutcome Refused(string code, string message) => new(null, new WorksheetFailure(code, message), 0);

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

    private static string FailureMessage(ExecutionResult execution, Sanitizer sanitizer, WorksheetSessionStart start)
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

    private sealed record Live(RunDatabase Run, WorksheetReader Reader, IReadOnlyList<WorksheetTableInfo> Tables, DateTimeOffset ExpiresAt, WorksheetLimits Limits, Sanitizer Sanitizer)
    {
        public Dictionary<Guid, CancellationTokenSource> Running { get; } = [];

        public bool Ended { get; set; }
    }
}
