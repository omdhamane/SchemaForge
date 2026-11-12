using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;
using SandboxWorker.Application;
using SandboxWorker.Infrastructure.Database;
using SandboxWorker.Infrastructure.Messaging;
using SandboxWorker.IntegrationTests.Support;

namespace SandboxWorker.IntegrationTests;

/// <summary>
/// T053 (FR-005, FR-042; contracts/execution.md §1): jobs that weren't published by the orchestrator
/// or don't match the contract are refused before anything is provisioned, and logged as
/// <c>sandbox_message_refused</c>; none leaves a database behind. (A job whose script doesn't match
/// its scriptSha256 is accepted here and failed with SCRIPT_MISMATCH by the use case, without
/// executing: SandboxWorker.UnitTests ExecuteRunTests.ScriptMismatch_IsRefusedWithoutExecuting.)
/// </summary>
public sealed class ForgedJobTests(SandboxDbFixture db)
{
    private const string Script = "BEGIN;\nCREATE TABLE a (id int);\nCOMMIT;\n";
    private readonly RecordingLogger _logger = new();
    private readonly NpgsqlSandboxDatabase _database = new(db.Settings, TimeProvider.System);

    private JobConsumer Consumer() => new(new RabbitMqSettings("localhost", 5672, "worker", "unused", 1), EmptyServices.Instance, TimeProvider.System, _logger);

    private static Dictionary<string, object?> ValidJob()
    {
        var runId = Guid.CreateVersion7();
        return new Dictionary<string, object?>
        {
            ["eventId"] = Guid.CreateVersion7(),
            ["eventType"] = "RunRequested",
            ["eventVersion"] = 1,
            ["occurredAt"] = DateTimeOffset.UtcNow,
            ["correlationId"] = "corr-1",
            ["projectId"] = Guid.CreateVersion7(),
            ["idempotencyKey"] = $"{runId}:RunRequested",
            ["runId"] = runId,
            ["ownerId"] = Guid.CreateVersion7(),
            ["revision"] = 1,
            ["script"] = Script,
            ["scriptSha256"] = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(Script))),
            ["limits"] = new Dictionary<string, object?> { ["timeSeconds"] = 30 },
        };
    }

    private static BasicDeliverEventArgs Delivery(string? userId, byte[] body) =>
        new("tag", 1, redelivered: false, "sandbox.jobs", "run", new BasicProperties { UserId = userId, Type = "RunRequested" }, body);

    private static byte[] Json(object value) => JsonSerializer.SerializeToUtf8Bytes(value);

    [Fact]
    public void AValidJob_FromTheOrchestrator_IsAccepted()
    {
        var job = Consumer().Accept(Delivery("orchestrator", Json(ValidJob())));
        Assert.NotNull(job);
        Assert.Equal(Script, job.Script);
    }

    public static TheoryData<string, string?, string> Forged()
    {
        var data = new TheoryData<string, string?, string>();
        data.Add("published as the worker", "worker", JsonSerializer.Serialize(ValidJob()));
        data.Add("without a user-id", null, JsonSerializer.Serialize(ValidJob()));
        var missing = ValidJob();
        missing.Remove("idempotencyKey");
        missing.Remove("correlationId");
        data.Add("missing envelope fields", "orchestrator", JsonSerializer.Serialize(missing));
        var notUuid = ValidJob();
        notUuid["runId"] = "../../etc/passwd";
        data.Add("a runId that isn't a UUID", "orchestrator", JsonSerializer.Serialize(notUuid));
        var extra = ValidJob();
        extra["sql"] = "DROP DATABASE postgres";
        data.Add("an extra field", "orchestrator", JsonSerializer.Serialize(extra));
        var longer = ValidJob();
        longer["limits"] = new Dictionary<string, object?> { ["timeSeconds"] = 3600 };
        data.Add("a longer time limit", "orchestrator", JsonSerializer.Serialize(longer));
        data.Add("not JSON", "orchestrator", "DROP DATABASE postgres;");
        return data;
    }

    [Theory]
    [MemberData(nameof(Forged))]
    public async Task AForgedJob_IsRefused_AndLeavesNoDatabase(string why, string? userId, string body)
    {
        var job = Consumer().Accept(Delivery(userId, Encoding.UTF8.GetBytes(body)));
        Assert.True(job is null, why);
        Assert.Contains("sandbox_message_refused", _logger.Lines);

        // Other tests run in parallel against the same server, so look only for this job's database.
        var runId = body.StartsWith('{') && JsonDocument.Parse(body).RootElement.TryGetProperty("runId", out var id) && Guid.TryParse(id.GetString(), out var parsed) ? parsed : (Guid?)null;
        if (runId is { } value)
        {
            Assert.DoesNotContain(RunDatabase.For(value).Name, await _database.ListRunNamesAsync(default));
        }
    }

    private sealed class EmptyServices : IServiceProvider
    {
        public static readonly EmptyServices Instance = new();

        public object? GetService(Type serviceType) => null;
    }

    private sealed class RecordingLogger : ILogger<JobConsumer>
    {
        private readonly List<string> _lines = [];

        public IReadOnlyList<string> Lines
        {
            get
            {
                lock (_lines)
                {
                    return [.. _lines];
                }
            }
        }

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            ArgumentNullException.ThrowIfNull(formatter);
            lock (_lines)
            {
                _lines.Add(formatter(state, exception));
            }
        }
    }
}
