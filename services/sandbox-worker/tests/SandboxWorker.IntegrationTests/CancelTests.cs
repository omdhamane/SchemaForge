using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;
using SandboxWorker.Application;
using SandboxWorker.Domain;
using SandboxWorker.Infrastructure.Database;
using SandboxWorker.Infrastructure.Messaging;
using SandboxWorker.IntegrationTests.Support;

namespace SandboxWorker.IntegrationTests;

/// <summary>
/// T076 (FR-026; contracts/execution.md §1, §3) against the real sandbox-db image: a cancel stops
/// a running script within seconds and its database is dropped; a job cancelled before it started
/// is never provisioned; only the orchestrator's cancel requests count.
/// </summary>
public sealed class CancelTests(SandboxDbFixture db)
{
    private readonly NpgsqlSandboxDatabase _database = new(db.Settings, TimeProvider.System);
    private readonly CancelledRuns _cancels = new(TimeProvider.System);
    private readonly RecordingEvents _events = new();

    private static Job NewJob(string script) =>
        new(Guid.CreateVersion7(), Guid.CreateVersion7(), "corr", script, Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(script))), 30, Redelivered: false);

    private ExecuteRun Use() => new(_database, _events, new RunsInFlight(), TimeProvider.System) { Cancels = _cancels };

    [Fact]
    public async Task ACancel_StopsARunningScriptWithin5Seconds_AndDropsItsDatabase()
    {
        var job = NewJob("SELECT pg_sleep(20)");
        var watch = Stopwatch.StartNew();
        var running = Use().HandleAsync(job, default, default);
        while (_events.Started is null)
        {
            await Task.Delay(50);
        }

        await Task.Delay(500);
        var cancelledAt = watch.Elapsed;
        _cancels.Cancel(job.RunId);
        await running;

        Assert.True(watch.Elapsed - cancelledAt < TimeSpan.FromSeconds(5), $"stopped {(watch.Elapsed - cancelledAt).TotalSeconds:0.0} s after the cancel");
        Assert.Equal(Outcome.Cancelled, _events.Outcome);
        Assert.DoesNotContain(RunDatabase.NameFor(job.RunId), await _database.ListRunNamesAsync(default));
    }

    [Fact]
    public async Task AJobCancelledBeforeItStarted_IsNeverProvisioned()
    {
        var job = NewJob("CREATE TABLE a (id int)");
        _cancels.Cancel(job.RunId);
        await Use().HandleAsync(job, default, default);
        Assert.Null(_events.Started);
        Assert.Equal(Outcome.Cancelled, _events.Outcome);
        Assert.DoesNotContain(RunDatabase.NameFor(job.RunId), await _database.ListRunNamesAsync(default));
    }

    [Theory]
    [InlineData("orchestrator", true, true)]
    [InlineData("worker", true, false)]
    [InlineData("orchestrator", false, false)]
    public void OnlyTheOrchestratorsWellFormedCancel_Counts(string userId, bool wellFormed, bool counts)
    {
        var consumer = new ControlConsumer(new RabbitMqSettings("localhost", 5672, "worker", "unused", 1), _cancels, TimeProvider.System, NullLogger<ControlConsumer>.Instance);
        var runId = Guid.CreateVersion7();
        var message = new Dictionary<string, object?>
        {
            ["eventId"] = Guid.CreateVersion7(),
            ["eventType"] = "RunCancelRequested",
            ["eventVersion"] = 1,
            ["occurredAt"] = DateTimeOffset.UtcNow,
            ["correlationId"] = "corr",
            ["projectId"] = Guid.CreateVersion7(),
            ["idempotencyKey"] = $"{runId}:RunCancelRequested",
            ["runId"] = wellFormed ? runId : "not-a-uuid",
        };
        var delivery = new BasicDeliverEventArgs("tag", 1, false, "sandbox.control", string.Empty, new BasicProperties { UserId = userId }, JsonSerializer.SerializeToUtf8Bytes(message));
        Assert.Equal(counts, consumer.Handle(delivery));
        Assert.Equal(counts, _cancels.IsCancelled(runId));
    }

    private sealed class RecordingEvents : IRunEvents
    {
        public DateTimeOffset? Started { get; private set; }
        public Outcome? Outcome { get; private set; }

        public Task StartedAsync(Job job, DateTimeOffset startedAt, CancellationToken cancellationToken)
        {
            Started = startedAt;
            return Task.CompletedTask;
        }

        public Task FinishedAsync(Job job, Outcome outcome, FailureKind? failure, string? limitReached, DateTimeOffset finishedAt, IReadOnlyList<LogEntryData> log, IReadOnlyList<IntrospectedTable>? result, CancellationToken cancellationToken)
        {
            Outcome = outcome;
            return Task.CompletedTask;
        }
    }
}
