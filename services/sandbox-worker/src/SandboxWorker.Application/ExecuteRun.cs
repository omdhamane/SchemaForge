using System.Security.Cryptography;
using System.Text;
using SandboxWorker.Domain;

namespace SandboxWorker.Application;

/// <summary>A job as received, after the broker-level checks (user-id, schema) passed.</summary>
public sealed record Job(Guid RunId, Guid ProjectId, string CorrelationId, string Script, string ScriptSha256, int TimeSeconds, bool Redelivered);

/// <summary>The database objects of a run (data-model.md §6), named by the worker, never by the message.</summary>
public sealed record RunDatabase(string Name, string Password)
{
    /// <summary><c>run_&lt;run ID without dashes&gt;</c>.</summary>
    public static string NameFor(Guid runId) => "run_" + runId.ToString("N");

    public static RunDatabase For(Guid runId) =>
        new(NameFor(runId), Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_'));
}

/// <summary>How the script's execution ended (contracts/execution.md §3).</summary>
public sealed record ExecutionResult(Outcome Outcome, FailureKind? Failure, DatabaseError? Error, IReadOnlyList<DatabaseError> Notices)
{
    public static ExecutionResult Succeeded(IReadOnlyList<DatabaseError> notices) => new(Outcome.Succeeded, null, null, notices);
}

/// <summary>The sandbox database server, as <c>sandbox_admin</c> and as a run role (research R2 – R4).</summary>
public interface ISandboxDatabase
{
    /// <summary>Creates the role and database; false when the database already exists (a duplicate delivery, FR-018).</summary>
    Task<bool> ProvisionAsync(RunDatabase run, CancellationToken cancellationToken);

    /// <summary>Runs the script as the run role under the deadline; <paramref name="cancel"/> stops it early.</summary>
    Task<ExecutionResult> ExecuteAsync(RunDatabase run, string script, DeadlinePolicy deadline, CancellationToken cancel, CancellationToken stopping);

    /// <summary>The run database's size in bytes, as <c>sandbox_admin</c>.</summary>
    Task<long> SizeAsync(RunDatabase run, CancellationToken cancellationToken);

    /// <summary>Reads the run's objects from the catalog, as the run role (contracts/execution.md §4).</summary>
    Task<IReadOnlyList<IntrospectedTable>> IntrospectAsync(RunDatabase run, CancellationToken cancellationToken);

    /// <summary>Terminates the run's backends and drops its database and role (contracts/execution.md §6).</summary>
    Task TeardownAsync(string runName, CancellationToken cancellationToken);

    /// <summary>The names of every run database and role that exist.</summary>
    Task<IReadOnlyList<string>> ListRunNamesAsync(CancellationToken cancellationToken);

    /// <summary>The run databases that have at least one session connected (a live run's).</summary>
    Task<IReadOnlySet<string>> ConnectedRunNamesAsync(CancellationToken cancellationToken);
}

/// <summary>The worker's outgoing events (packages/contracts/asyncapi/schemas).</summary>
public interface IRunEvents
{
    Task StartedAsync(Job job, DateTimeOffset startedAt, CancellationToken cancellationToken);

    Task FinishedAsync(Job job, Outcome outcome, FailureKind? failure, string? limitReached, DateTimeOffset finishedAt, IReadOnlyList<LogEntryData> log, IReadOnlyList<IntrospectedTable>? result, CancellationToken cancellationToken);
}

/// <summary>
/// Executes one job (research R10; contracts/execution.md): the accept checks, provisioning,
/// execution under the deadline, introspection and sanitization, then — always — teardown, and only
/// after teardown the RunFinished event, so "finished" always means "cleaned up" (FR-016).
/// </summary>
public sealed class ExecuteRun(ISandboxDatabase database, IRunEvents events, RunsInFlight inFlight, TimeProvider clock)
{
    public const long MaxDatabaseBytes = 256L * 1024 * 1024;

    /// <summary>Teardown is tried this many times (contracts/execution.md §6).</summary>
    public const int TeardownAttempts = 3;

    /// <summary>The pause between teardown attempts (1 s; tests set zero).</summary>
    public TimeSpan TeardownRetryPause { get; init; } = TimeSpan.FromSeconds(1);

    /// <summary>Cancel requests heard by this worker (null: none are, as in tests of other rules).</summary>
    public CancelledRuns? Cancels { get; init; }

    /// <summary>Called when every teardown attempt failed (the host logs <c>sandbox_teardown_failed</c>); the sweeper removes what's left.</summary>
    public Action<Guid, string>? TeardownFailed { get; init; }

    public async Task HandleAsync(Job job, CancellationToken cancel, CancellationToken stopping)
    {
        ArgumentNullException.ThrowIfNull(job);
        var log = new RunLog(clock.GetUtcNow());
        if (job.Redelivered)
        {
            // A previous attempt died mid-run: report it, never run it twice (US3 AS5, FR-018).
            log.Timeline("The sandbox stopped unexpectedly", clock.GetUtcNow());
            await events.FinishedAsync(job, Outcome.Failed, FailureKind.WorkerStopped, null, clock.GetUtcNow(), log.Entries(), null, stopping).ConfigureAwait(false);
            return;
        }

        if (!string.Equals(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(job.Script))), job.ScriptSha256, StringComparison.Ordinal))
        {
            log.Timeline("The script did not match the one generated for this run", clock.GetUtcNow());
            await events.FinishedAsync(job, Outcome.Failed, FailureKind.ScriptMismatch, null, clock.GetUtcNow(), log.Entries(), null, stopping).ConfigureAwait(false);
            return;
        }

        if (Cancels?.IsCancelled(job.RunId) == true)
        {
            // Cancelled while it waited: nothing is provisioned or executed (contracts/execution.md §1).
            log.Timeline("Cancelled before it started", clock.GetUtcNow());
            await events.FinishedAsync(job, Outcome.Cancelled, null, null, clock.GetUtcNow(), log.Entries(), null, stopping).ConfigureAwait(false);
            return;
        }

        var run = RunDatabase.For(job.RunId);
        if (!inFlight.TryAdd(run.Name))
        {
            return;
        }

        using var tracking = Cancels?.Track(job.RunId);
        using var cancelled = CancellationTokenSource.CreateLinkedTokenSource(cancel, tracking?.Token ?? CancellationToken.None);

        var outcome = Outcome.Failed;
        FailureKind? failure = FailureKind.WorkerStopped;
        List<IntrospectedTable>? result = null;
        var sanitizer = new Sanitizer(run.Name);
        try
        {
            if (!await database.ProvisionAsync(run, stopping).ConfigureAwait(false))
            {
                // The database exists: another delivery of this job owns it (FR-018). Nothing to do.
                return;
            }

            log.Timeline("Created the run's database and role", clock.GetUtcNow());
            await events.StartedAsync(job, clock.GetUtcNow(), stopping).ConfigureAwait(false);
            log.Timeline("Running the script", clock.GetUtcNow());
            var execution = await database.ExecuteAsync(run, job.Script, new DeadlinePolicy(TimeSpan.FromSeconds(job.TimeSeconds)), cancelled.Token, stopping).ConfigureAwait(false);
            foreach (var notice in execution.Notices.Where(n => Sanitizer.KeepsNotice(n.Severity)))
            {
                log.Add(sanitizer.Notice(notice, job.Script, clock.GetUtcNow()));
            }

            if (execution.Error is { } error)
            {
                log.Add(sanitizer.Error(error, job.Script, clock.GetUtcNow()));
            }

            (outcome, failure) = (execution.Outcome, execution.Failure);
            if (outcome == Outcome.Succeeded && await database.SizeAsync(run, stopping).ConfigureAwait(false) > MaxDatabaseBytes)
            {
                (outcome, failure) = (Outcome.Failed, FailureKind.SizeLimit);
            }

            if (outcome == Outcome.Succeeded)
            {
                result = Sanitize(sanitizer, Introspection.Order(await database.IntrospectAsync(run, stopping).ConfigureAwait(false)));
                log.Timeline($"The script succeeded: {result.Count} tables", clock.GetUtcNow());
            }
            else
            {
                log.Timeline(outcome switch
                {
                    Outcome.TimedOut => $"Stopped: the run reached its limit of {job.TimeSeconds} seconds",
                    Outcome.Cancelled => "Stopped: the run was cancelled",
                    _ => failure is { } kind && Failures.LimitReached(kind, job.TimeSeconds) is { } limit ? $"Stopped: the run reached {limit}" : "The script failed",
                }, clock.GetUtcNow());
            }
        }
        finally
        {
            // Always, whatever happened above (FR-016): 3 attempts, then the sweeper. RunFinished is
            // published either way, so a run never stays "running".
            try
            {
                if (await TeardownAsync(job.RunId, run.Name).ConfigureAwait(false))
                {
                    log.Timeline("Dropped the run's database and role", clock.GetUtcNow());
                }
                else
                {
                    log.Timeline("The run's database will be dropped within minutes", clock.GetUtcNow());
                }
            }
            finally
            {
                inFlight.Remove(run.Name);
            }
        }

        var limitReached = failure is { } reached ? Failures.LimitReached(reached, job.TimeSeconds) : null;
        await events.FinishedAsync(job, outcome, outcome is Outcome.Failed or Outcome.TimedOut ? failure : null, limitReached, clock.GetUtcNow(), log.Entries(), result, stopping).ConfigureAwait(false);
    }

    private async Task<bool> TeardownAsync(Guid runId, string name)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await database.TeardownAsync(name, CancellationToken.None).ConfigureAwait(false);
                return true;
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                if (attempt == TeardownAttempts)
                {
                    TeardownFailed?.Invoke(runId, exception.GetType().Name);
                    return false;
                }
            }

            await Task.Delay(TeardownRetryPause, clock, CancellationToken.None).ConfigureAwait(false);
        }
    }

    private static List<IntrospectedTable> Sanitize(Sanitizer sanitizer, IReadOnlyList<IntrospectedTable> tables) =>
        [.. tables.Select(table => table with
        {
            Columns = [.. table.Columns.Select(c => c with { Default = sanitizer.OptionalText(c.Default) })],
            Constraints = [.. table.Constraints.Select(c => c with { Definition = sanitizer.Text(c.Definition) })],
        })];
}

/// <summary>The run databases this worker process holds right now; the sweeper leaves them alone.</summary>
public sealed class RunsInFlight
{
    private readonly HashSet<string> _names = new(StringComparer.Ordinal);
    private readonly Lock _gate = new();

    public bool TryAdd(string name)
    {
        lock (_gate)
        {
            return _names.Add(name);
        }
    }

    public void Remove(string name)
    {
        lock (_gate)
        {
            _names.Remove(name);
        }
    }

    public bool Contains(string name)
    {
        lock (_gate)
        {
            return _names.Contains(name);
        }
    }
}

/// <summary>
/// Drops every run database and role not held by a run in flight on this worker (research R10,
/// FR-016): at start and every 60 s, so a crash leaves nothing behind for long.
/// </summary>
/// <summary>
/// Drops run databases and roles that no run uses (FR-016): not in flight here, and older than any
/// run can last. The age matters when another process provisions runs on the same server (the
/// containment probe, a second worker): their runs are never in this worker's in-flight set. Run
/// IDs are UUIDv7, so a run's name carries its creation time; a name without one counts as old.
/// With a sweep every 60 s, a leftover is gone within 3 minutes.
/// </summary>
public sealed class Sweep(ISandboxDatabase database, RunsInFlight inFlight, TimeProvider? clock = null)
{
    public static readonly TimeSpan Interval = TimeSpan.FromSeconds(60);

    /// <summary>Longer than a run can last: 30 s, 2 s to terminate, provisioning and introspection.</summary>
    public static readonly TimeSpan MinimumAge = TimeSpan.FromMinutes(2);

    /// <summary>
    /// A younger run with no session connected is an orphan (its worker died) once it is this old:
    /// longer than the gap between provisioning a run and connecting to it.
    /// </summary>
    public static readonly TimeSpan OrphanAge = TimeSpan.FromSeconds(10);

    /// <summary>When the run named <paramref name="name"/> was created, from its UUIDv7; null if the name has none.</summary>
    public static DateTimeOffset? CreatedAt(string name)
    {
        ArgumentNullException.ThrowIfNull(name);
        if (!name.StartsWith("run_", StringComparison.Ordinal) || !Guid.TryParseExact(name[4..], "N", out var id) || id.Version != 7)
        {
            return null;
        }

        var hex = id.ToString("N");
        var milliseconds = long.Parse(hex[..12], System.Globalization.NumberStyles.HexNumber, System.Globalization.CultureInfo.InvariantCulture);
        return DateTimeOffset.FromUnixTimeMilliseconds(milliseconds);
    }

    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var now = (clock ?? TimeProvider.System).GetUtcNow();
        var dropped = 0;
        var names = await database.ListRunNamesAsync(cancellationToken).ConfigureAwait(false);
        var connected = names.Count == 0 ? new HashSet<string>() : await database.ConnectedRunNamesAsync(cancellationToken).ConfigureAwait(false);
        foreach (var name in names)
        {
            if (inFlight.Contains(name) || IsYoungAndLive(name, now, connected))
            {
                continue;
            }

            await database.TeardownAsync(name, cancellationToken).ConfigureAwait(false);
            dropped++;
        }

        return dropped;
    }

    /// <summary>
    /// Kept: younger than <see cref="MinimumAge"/>, and either still connected (another process's
    /// live run, such as the containment probe) or younger than <see cref="OrphanAge"/> (just
    /// provisioned). A run whose worker was killed has no session left, so it is dropped at the next
    /// sweep, the one at startup included. A name without a creation time counts as old.
    /// </summary>
    private static bool IsYoungAndLive(string name, DateTimeOffset now, IReadOnlySet<string> connected) =>
        CreatedAt(name) is { } created
            && now - created < MinimumAge
            && (connected.Contains(name) || now - created < OrphanAge);
}

/// <summary>
/// Completes when the worker's first sweep has finished, so jobs are taken only after a dead
/// worker's leftovers are gone (FR-016).
/// </summary>
public sealed class StartupSweep
{
    private readonly TaskCompletionSource _done = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public Task Done => _done.Task;

    public void MarkDone() => _done.TrySetResult();
}
