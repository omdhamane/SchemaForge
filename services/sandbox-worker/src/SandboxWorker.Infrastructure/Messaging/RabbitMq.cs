using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;
using RabbitMQ.Client.Exceptions;
using SandboxWorker.Application;
using SandboxWorker.Domain;
using SchemaForge.Contracts.SandboxMessages;

namespace SandboxWorker.Infrastructure.Messaging;

/// <summary>The broker connection settings (research R6, R8); the password comes from a per-start file.</summary>
public sealed record RabbitMqSettings(string Host, int Port, string User, string PasswordFile, int Slots)
{
    /// <summary>Names this worker's control queue (SF_WORKER_ID: lowercase letters, digits and dashes).</summary>
    public string WorkerId { get; init; } = "main";

    public const string RunsQueue = "sandbox.runs";
    public const string ResultsExchange = "sandbox.results";

    /// <summary>The broker-verified sender of jobs (AMQP user-id, ADR-0013).</summary>
    public const string OrchestratorUser = "orchestrator";

    public ConnectionFactory Factory() => new()
    {
        HostName = Host,
        Port = Port,
        UserName = User,
        Password = File.ReadAllText(PasswordFile).Trim(),
        ClientProvidedName = "sandbox-worker",
        AutomaticRecoveryEnabled = false,
        RequestedHeartbeat = TimeSpan.FromSeconds(20),
    };
}

/// <summary>
/// Publishes RunStarted and RunFinished to <c>sandbox.results</c> with publisher confirms; the
/// AMQP user-id is <c>worker</c>, verified by the broker (research R6, R16).
/// </summary>
public sealed class RabbitMqRunEvents(IChannel channel, TimeProvider clock) : IRunEvents
{
    private static readonly JsonSerializerOptions Json = new()
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.Never,
        TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver { Modifiers = { OmitAbsentRows } },
    };

    /// <summary>
    /// Feature 010: a table without rows has no <c>rows</c> key (sandbox-rows.md), so results of
    /// models without data are unchanged; every other null keeps being written.
    /// </summary>
    private static void OmitAbsentRows(System.Text.Json.Serialization.Metadata.JsonTypeInfo info)
    {
        if (info.Type != typeof(ResultTable))
        {
            return;
        }

        foreach (var property in info.Properties)
        {
            if (property.Name == "rows")
            {
                property.ShouldSerialize = static (_, value) => value is not null;
            }
        }
    }

    public Task StartedAsync(Job job, DateTimeOffset startedAt, CancellationToken cancellationToken) =>
        PublishAsync("RunStarted", job, StartedMessage(job, startedAt, clock.GetUtcNow()), cancellationToken);

    public Task FinishedAsync(Job job, Outcome outcome, FailureKind? failure, string? limitReached, DateTimeOffset finishedAt, IReadOnlyList<LogEntryData> log, IReadOnlyList<IntrospectedTable>? result, CancellationToken cancellationToken) =>
        PublishAsync("RunFinished", job, FinishedMessage(job, outcome, failure, limitReached, finishedAt, log, result, clock.GetUtcNow()), cancellationToken);

    /// <summary>The RunStarted body (the generated message type); public for the contract tests.</summary>
    public static byte[] StartedMessage(Job job, DateTimeOffset startedAt, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(job);
        var message = new RunStarted
        {
            EventId = Guid.CreateVersion7(),
            EventType = "RunStarted",
            EventVersion = 1,
            OccurredAt = now,
            CorrelationId = job.CorrelationId,
            ProjectId = job.ProjectId,
            IdempotencyKey = $"{job.RunId}:RunStarted",
            RunId = job.RunId,
            StartedAt = startedAt,
        };
        return JsonSerializer.SerializeToUtf8Bytes(message, Json);
    }

    /// <summary>The RunFinished body (the generated message type); public for the contract tests.</summary>
    public static byte[] FinishedMessage(Job job, Outcome outcome, FailureKind? failure, string? limitReached, DateTimeOffset finishedAt, IReadOnlyList<LogEntryData> log, IReadOnlyList<IntrospectedTable>? result, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(job);
        ArgumentNullException.ThrowIfNull(log);
        var message = new RunFinished
        {
            EventId = Guid.CreateVersion7(),
            EventType = "RunFinished",
            EventVersion = 1,
            OccurredAt = now,
            CorrelationId = job.CorrelationId,
            ProjectId = job.ProjectId,
            IdempotencyKey = $"{job.RunId}:RunFinished",
            RunId = job.RunId,
            Status = Failures.StatusName(outcome),
            FailureCode = failure is { } kind ? Failures.Name(kind) : null,
            LimitReached = limitReached,
            FinishedAt = finishedAt,
            Log = [.. log.Select(entry => new LogEntry
            {
                At = entry.At,
                Kind = entry.Kind,
                Message = entry.Message,
                Detail = entry.Detail,
                Hint = entry.Hint,
                SqlState = entry.SqlState,
                Line = entry.Line,
                Column = entry.Column,
            })],
            Result = result is null ? null : new RunResult
            {
                Tables = [.. result.Select(table => new ResultTable
                {
                    Schema = table.Schema,
                    Name = table.Name,
                    Columns = [.. table.Columns.Select(c => new ResultColumn { Name = c.Name, Position = c.Position, Type = c.Type, Nullable = c.Nullable, Default = c.Default, Identity = c.Identity })],
                    Constraints = [.. table.Constraints.Select(c => new ResultConstraint
                    {
                        Name = c.Name,
                        Kind = c.Kind,
                        Columns = c.Columns,
                        Definition = c.Definition,
                        References = c.References is { } r ? new ResultReference { Table = r.Table, Columns = r.Columns, OnDelete = r.OnDelete, OnUpdate = r.OnUpdate } : null,
                    })],
                    Indexes = [.. table.Indexes.Select(i => new ResultIndex { Name = i.Name, Columns = i.Columns, Unique = i.Unique, Method = i.Method })],
                    // Feature 010: NULL values stay JSON null (the generated type has non-null strings).
                    Rows = table.Rows is { } rows
                        ? new ResultRows
                        {
                            Columns = rows.Columns,
                            Values = [.. rows.Values.Select(row => (IReadOnlyList<string>)[.. row.Select(value => value!)])],
                            Total = rows.Total,
                        }
                        : null,
                })],
            },
        };
        return JsonSerializer.SerializeToUtf8Bytes(message, Json);
    }

    private async Task PublishAsync(string type, Job job, byte[] body, CancellationToken cancellationToken)
    {
        var properties = new BasicProperties
        {
            MessageId = $"{job.RunId}:{type}",
            CorrelationId = job.CorrelationId,
            ContentType = "application/json",
            DeliveryMode = DeliveryModes.Persistent,
            Type = type,
            UserId = "worker",
        };
        await channel.BasicPublishAsync(RabbitMqSettings.ResultsExchange, "event", mandatory: true, properties, body, cancellationToken).ConfigureAwait(false);
    }
}

/// <summary>
/// Takes jobs from <c>sandbox.runs</c>: <see cref="RabbitMqSettings.Slots"/> channels with prefetch 1
/// each, so at most that many runs execute at once (FR-012a). A job is acked only after its
/// RunFinished is confirmed; if the worker dies before, the job is redelivered and reported as
/// stopped (contracts/execution.md §7). Jobs whose user-id isn't <c>orchestrator</c> or that fail
/// their schema are dropped and logged, never executed (FR-005, FR-042).
/// </summary>
public sealed class JobConsumer(RabbitMqSettings settings, IServiceProvider services, TimeProvider clock, ILogger<JobConsumer> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var connection = await settings.Factory().CreateConnectionAsync(stoppingToken).ConfigureAwait(false);
                // A dead worker's leftovers are swept first (at most 60 s; FR-016).
                if (services.GetService(typeof(StartupSweep)) is StartupSweep sweep)
                {
                    await Task.WhenAny(sweep.Done, Task.Delay(TimeSpan.FromSeconds(60), clock, stoppingToken)).ConfigureAwait(false);
                }

                // Cancel requests sent while the worker was down are read first (at most 10 s).
                if (services.GetService(typeof(CancelledRuns)) is CancelledRuns cancels)
                {
                    await Task.WhenAny(cancels.Ready, Task.Delay(TimeSpan.FromSeconds(10), clock, stoppingToken)).ConfigureAwait(false);
                }

                var channels = new List<IChannel>();
                for (var slot = 0; slot < settings.Slots; slot++)
                {
                    var channel = await connection.CreateChannelAsync(new CreateChannelOptions(publisherConfirmationsEnabled: true, publisherConfirmationTrackingEnabled: true), stoppingToken).ConfigureAwait(false);
                    await channel.BasicQosAsync(0, 1, false, stoppingToken).ConfigureAwait(false);
                    var consumer = new AsyncEventingBasicConsumer(channel);
                    consumer.ReceivedAsync += (_, delivery) => HandleAsync(channel, delivery, stoppingToken);
                    await channel.BasicConsumeAsync(RabbitMqSettings.RunsQueue, autoAck: false, consumer, stoppingToken).ConfigureAwait(false);
                    channels.Add(channel);
                }

                WorkerLog.Consuming(logger, settings.Slots);
                while (connection.IsOpen && !stoppingToken.IsCancellationRequested)
                {
                    await Task.Delay(TimeSpan.FromSeconds(1), clock, stoppingToken).ConfigureAwait(false);
                }

                foreach (var channel in channels)
                {
                    await channel.DisposeAsync().ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception) when (exception is BrokerUnreachableException or AlreadyClosedException or OperationInterruptedException or IOException or FileNotFoundException)
            {
                WorkerLog.BrokerUnavailable(logger, exception.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(2), clock, stoppingToken).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Accepts, executes and acks one job; public for the integration tests.</summary>
    public async Task HandleAsync(IChannel channel, BasicDeliverEventArgs delivery, CancellationToken stoppingToken)
    {
        ArgumentNullException.ThrowIfNull(channel);
        ArgumentNullException.ThrowIfNull(delivery);
        var job = Accept(delivery);
        if (job is not null)
        {
            var execute = new ExecuteRun(
                (ISandboxDatabase)services.GetService(typeof(ISandboxDatabase))!,
                new RabbitMqRunEvents(channel, clock),
                (RunsInFlight)services.GetService(typeof(RunsInFlight))!,
                clock)
            {
                TeardownFailed = (runId, error) => WorkerLog.TeardownFailed(logger, runId, error),
                Cancels = (CancelledRuns?)services.GetService(typeof(CancelledRuns)),
            };
            try
            {
                await execute.HandleAsync(job, CancellationToken.None, stoppingToken).ConfigureAwait(false);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // Teardown already ran; the job is acked so it isn't redelivered into a loop.
                WorkerLog.RunFailedUnexpectedly(logger, job.RunId, exception.GetType().Name);
            }
        }

        await channel.BasicAckAsync(delivery.DeliveryTag, multiple: false, stoppingToken).ConfigureAwait(false);
    }

    /// <summary>The checks of contracts/execution.md §1 that happen before the use case.</summary>
    public Job? Accept(BasicDeliverEventArgs delivery)
    {
        ArgumentNullException.ThrowIfNull(delivery);
        if (!string.Equals(delivery.BasicProperties.UserId, RabbitMqSettings.OrchestratorUser, StringComparison.Ordinal))
        {
            WorkerLog.MessageRefused(logger, "user-id");
            return null;
        }

        JsonElement message;
        try
        {
            using var document = JsonDocument.Parse(delivery.Body);
            message = document.RootElement.Clone();
        }
        catch (JsonException)
        {
            WorkerLog.MessageRefused(logger, "json");
            return null;
        }

        if (!MessageSchemas.IsValid("RunRequested", message))
        {
            WorkerLog.MessageRefused(logger, "schema");
            return null;
        }

        var requested = message.Deserialize<RunRequested>()!;
        return new Job(requested.RunId, requested.ProjectId, requested.CorrelationId, requested.Script, requested.ScriptSha256, requested.Limits.TimeSeconds, delivery.Redelivered);
    }
}

/// <summary>
/// Listens on the control fanout (research R13): each worker binds its own durable queue
/// <c>sandbox.control.worker-&lt;SF_WORKER_ID&gt;</c> to <c>sandbox.control</c>, so every worker
/// hears every cancel request, including those sent while it was down (kept 10 minutes, like the
/// cancelled set). Jobs are taken only after that backlog is read (<see cref="CancelledRuns.Ready"/>),
/// so a run cancelled while it waited is never executed. A request counts only if the
/// broker-verified user-id is <c>orchestrator</c> and it matches its JSON Schema.
/// </summary>
public sealed class ControlConsumer(RabbitMqSettings settings, CancelledRuns cancels, TimeProvider clock, ILogger<ControlConsumer> logger) : BackgroundService
{
    public const string Exchange = "sandbox.control";

    /// <summary>This worker's control queue; SF_WORKER_ID must differ per replica.</summary>
    public static string QueueName(string workerId) => $"{Exchange}.worker-{workerId}";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var connection = await settings.Factory().CreateConnectionAsync(stoppingToken).ConfigureAwait(false);
                await using var channel = await connection.CreateChannelAsync(cancellationToken: stoppingToken).ConfigureAwait(false);
                var queue = QueueName(settings.WorkerId);
                var arguments = new Dictionary<string, object?> { ["x-message-ttl"] = (int)CancelledRuns.Keep.TotalMilliseconds };
                await channel.QueueDeclareAsync(queue, durable: true, exclusive: false, autoDelete: false, arguments, cancellationToken: stoppingToken).ConfigureAwait(false);
                await channel.QueueBindAsync(queue, Exchange, string.Empty, cancellationToken: stoppingToken).ConfigureAwait(false);
                var consumer = new AsyncEventingBasicConsumer(channel);
                consumer.ReceivedAsync += (_, delivery) =>
                {
                    Handle(delivery);
                    return Task.CompletedTask;
                };
                await channel.BasicConsumeAsync(queue, autoAck: true, consumer, stoppingToken).ConfigureAwait(false);
                for (var wait = 0; wait < 50 && await channel.MessageCountAsync(queue, stoppingToken).ConfigureAwait(false) > 0; wait++)
                {
                    await Task.Delay(TimeSpan.FromMilliseconds(100), clock, stoppingToken).ConfigureAwait(false);
                }

                cancels.MarkReady();
                while (connection.IsOpen && !stoppingToken.IsCancellationRequested)
                {
                    await Task.Delay(TimeSpan.FromSeconds(1), clock, stoppingToken).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception) when (exception is BrokerUnreachableException or AlreadyClosedException or OperationInterruptedException or IOException or FileNotFoundException)
            {
                WorkerLog.BrokerUnavailable(logger, exception.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(2), clock, stoppingToken).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Validates and applies one cancel request; public for the integration tests.</summary>
    public bool Handle(BasicDeliverEventArgs delivery)
    {
        ArgumentNullException.ThrowIfNull(delivery);
        if (!string.Equals(delivery.BasicProperties.UserId, RabbitMqSettings.OrchestratorUser, StringComparison.Ordinal))
        {
            WorkerLog.MessageRefused(logger, "user-id");
            return false;
        }

        try
        {
            using var document = JsonDocument.Parse(delivery.Body);
            if (!MessageSchemas.IsValid("RunCancelRequested", document.RootElement))
            {
                WorkerLog.MessageRefused(logger, "schema");
                return false;
            }

            var request = document.RootElement.Deserialize<RunCancelRequested>()!;
            cancels.Cancel(request.RunId);
            WorkerLog.CancelReceived(logger, request.RunId);
            return true;
        }
        catch (JsonException)
        {
            WorkerLog.MessageRefused(logger, "json");
            return false;
        }
    }
}

/// <summary>Runs the sweeper at start and every 60 s (research R10, FR-016).</summary>
public sealed class SweepService(IServiceProvider services, TimeProvider clock, ILogger<SweepService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var sweep = new Sweep((ISandboxDatabase)services.GetService(typeof(ISandboxDatabase))!, (RunsInFlight)services.GetService(typeof(RunsInFlight))!, clock);
        var startup = services.GetService(typeof(StartupSweep)) as StartupSweep;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var dropped = await sweep.RunAsync(stoppingToken).ConfigureAwait(false);
                if (dropped > 0)
                {
                    WorkerLog.Swept(logger, dropped);
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                WorkerLog.SweepFailed(logger, exception.GetType().Name);
            }
            finally
            {
                // Jobs wait for the first sweep only; a failed one doesn't block them forever.
                startup?.MarkDone();
            }

            try
            {
                await Task.Delay(Sweep.Interval, clock, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }
}

/// <summary>Log lines of the worker (FR-044): run IDs and outcomes, never scripts or credentials.</summary>
public static partial class WorkerLog
{
#pragma warning disable SYSLIB1015
    [LoggerMessage(Level = LogLevel.Information, Message = "sandbox_worker_consuming")]
    public static partial void Consuming(ILogger logger, int slots);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sandbox_broker_unavailable")]
    public static partial void BrokerUnavailable(ILogger logger, string error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sandbox_message_refused")]
    public static partial void MessageRefused(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Error, Message = "sandbox_run_failed_unexpectedly")]
    public static partial void RunFailedUnexpectedly(ILogger logger, Guid runId, string error);

    [LoggerMessage(Level = LogLevel.Information, Message = "sandbox_sweep_dropped")]
    public static partial void Swept(ILogger logger, int count);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sandbox_sweep_failed")]
    public static partial void SweepFailed(ILogger logger, string error);

    [LoggerMessage(Level = LogLevel.Information, Message = "sandbox_cancel_received")]
    public static partial void CancelReceived(ILogger logger, Guid runId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sandbox_teardown_failed")]
    public static partial void TeardownFailed(ILogger logger, Guid runId, string error);
#pragma warning restore SYSLIB1015
}
