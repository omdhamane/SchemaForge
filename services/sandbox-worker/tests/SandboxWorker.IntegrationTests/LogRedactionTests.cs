using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;
using SandboxWorker.Application;
using SandboxWorker.Host.Hosting;
using SandboxWorker.Infrastructure.Messaging;
using SandboxWorker.IntegrationTests.Support;

namespace SandboxWorker.IntegrationTests;

/// <summary>
/// T083 (FR-044, Constitution VII.2): the worker's JSON log lines — as the host writes them, with
/// every field — hold no script and no password, whatever the jobs and cancel requests carried.
/// </summary>
public sealed class LogRedactionTests(SandboxDbFixture db)
{
    private const string Script = "BEGIN;\nCREATE TABLE secret_marker_table (id bigint);\nCOMMIT;\n";

    private static Dictionary<string, object?> Job(string script, string? sha = null)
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
            ["script"] = script,
            ["scriptSha256"] = sha ?? Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(script))),
            ["limits"] = new Dictionary<string, object?> { ["timeSeconds"] = 30 },
        };
    }

    [Fact]
    public void TheLogs_HoldNoScriptOrPassword()
    {
        var output = new StringWriter();
        using (var factory = LoggerFactory.Create(builder => builder.AddProvider(new JsonLineLoggerProvider(new LogSink(output), "sandbox-worker", TimeProvider.System))))
        {
            var consumer = new JobConsumer(new RabbitMqSettings("localhost", 5672, "worker", "unused", 1), EmptyServices.Instance, TimeProvider.System, factory.CreateLogger<JobConsumer>());
            var withSql = Job(Script);
            withSql["sql"] = Script;
            foreach (var (userId, body) in new[]
            {
                ("worker", JsonSerializer.SerializeToUtf8Bytes(Job(Script))),
                ("orchestrator", JsonSerializer.SerializeToUtf8Bytes(withSql)),
                ("orchestrator", Encoding.UTF8.GetBytes(Script)),
            })
            {
                consumer.Accept(new BasicDeliverEventArgs("t", 1, false, "sandbox.jobs", "run", new BasicProperties { UserId = userId }, body));
            }

            var control = new ControlConsumer(new RabbitMqSettings("localhost", 5672, "worker", "unused", 1), new CancelledRuns(TimeProvider.System), TimeProvider.System, factory.CreateLogger<ControlConsumer>());
            control.Handle(new BasicDeliverEventArgs("t", 2, false, "sandbox.control", string.Empty, new BasicProperties { UserId = "worker" }, Encoding.UTF8.GetBytes(Script)));
            WorkerLog.TeardownFailed(factory.CreateLogger("SandboxWorker"), Guid.CreateVersion7(), "PostgresException");
        }

        var logs = output.ToString();
        Assert.Contains("sandbox_message_refused", logs, StringComparison.Ordinal);
        Assert.DoesNotContain("secret_marker_table", logs, StringComparison.Ordinal);
        Assert.DoesNotContain(File.ReadAllText(db.Settings.AdminPasswordFile).Trim(), logs, StringComparison.Ordinal);
        foreach (var line in logs.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            using var _ = JsonDocument.Parse(line); // every line is JSON
        }
    }

    private sealed class EmptyServices : IServiceProvider
    {
        public static readonly EmptyServices Instance = new();

        public object? GetService(Type serviceType) => null;
    }
}
