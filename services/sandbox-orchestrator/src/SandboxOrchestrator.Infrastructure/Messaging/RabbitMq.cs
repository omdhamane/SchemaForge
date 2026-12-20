using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;
using RabbitMQ.Client.Exceptions;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;
using SchemaForge.Contracts.SandboxMessages;
using MessageLimits = SchemaForge.Contracts.SandboxMessages.RunLimits;

namespace SandboxOrchestrator.Infrastructure.Messaging;

/// <summary>The broker connection settings (research R6, R8); the password comes from a per-start file.</summary>
public sealed record RabbitMqSettings(string Host, int Port, string User, string PasswordFile)
{
    public const string JobsExchange = "sandbox.jobs";
    public const string ControlExchange = "sandbox.control";
    public const string EventsQueue = "sandbox.events";
    public const string ExpiredQueue = "sandbox.runs.expired";

    /// <summary>The broker-verified sender of events (AMQP user-id, ADR-0013).</summary>
    public const string WorkerUser = "worker";

    /// <summary>The broker-verified sender of jobs: dead-lettered jobs keep it.</summary>
    public const string OrchestratorUser = "orchestrator";

    public ConnectionFactory Factory() => new()
    {
        HostName = Host,
        Port = Port,
        UserName = User,
        Password = File.ReadAllText(PasswordFile).Trim(),
        ClientProvidedName = "sandbox-orchestrator",
        AutomaticRecoveryEnabled = true,
        RequestedHeartbeat = TimeSpan.FromSeconds(20),
    };
}

/// <summary>
/// One broker connection for the orchestrator: a publisher channel with confirms, and the events
/// consumer. Connects lazily and reconnects on demand, so the service starts (and reports not
/// ready) while the broker is still starting.
/// </summary>
public sealed class RabbitMqConnection(RabbitMqSettings settings) : IAsyncDisposable
{
    private readonly SemaphoreSlim _gate = new(1, 1);
    private IConnection? _connection;

    public async Task<IConnection> GetAsync(CancellationToken cancellationToken)
    {
        if (_connection is { IsOpen: true } open)
        {
            return open;
        }

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_connection is { IsOpen: true } again)
            {
                return again;
            }

            if (_connection is not null)
            {
                await _connection.DisposeAsync().ConfigureAwait(false);
            }

            _connection = await settings.Factory().CreateConnectionAsync(cancellationToken).ConfigureAwait(false);
            return _connection;
        }
        finally
        {
            _gate.Release();
        }
    }

    public bool IsOpen => _connection is { IsOpen: true };

    public async ValueTask DisposeAsync()
    {
        if (_connection is not null)
        {
            await _connection.DisposeAsync().ConfigureAwait(false);
        }

        _gate.Dispose();
    }
}

/// <summary>
/// Publishes jobs to <c>sandbox.jobs</c> with publisher confirms (research R6). The queue's
/// <c>reject-publish</c> overflow nacks a job when 50 are waiting: that is a "busy" answer, never a
/// silent drop (FR-032). The AMQP user-id is set, and RabbitMQ verifies it against the connection.
/// </summary>
public sealed class RabbitMqJobPublisher(RabbitMqConnection connection, RabbitMqSettings settings, TimeProvider clock, ILogger<RabbitMqJobPublisher> logger) : IJobPublisher, IDisposable
{
    public void Dispose() => _gate.Dispose();

    private readonly SemaphoreSlim _gate = new(1, 1);
    private IChannel? _channel;

    public async Task<PublishOutcome> PublishRunAsync(Run run, string script, int timeSeconds, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(run);
        var message = new RunRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "RunRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = run.CorrelationId,
            ProjectId = run.ProjectId,
            IdempotencyKey = $"{run.Id}:RunRequested",
            RunId = run.Id,
            OwnerId = run.Owner.Value,
            Revision = run.Revision,
            Script = script,
            ScriptSha256 = run.ScriptSha256,
            Limits = new MessageLimits { TimeSeconds = timeSeconds },
        };
        return await PublishAsync(RabbitMqSettings.JobsExchange, "run", mandatory: true, "RunRequested", run.Id, run.CorrelationId, JsonSerializer.SerializeToUtf8Bytes(message), cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Publishes a cancel request on the control fanout (research R13). Not mandatory: with no
    /// worker listening there is nothing to stop, and a queued run is cancelled by the orchestrator.
    /// </summary>
    public async Task<PublishOutcome> PublishCancelAsync(Run run, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(run);
        var message = new RunCancelRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "RunCancelRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = run.CorrelationId,
            ProjectId = run.ProjectId,
            IdempotencyKey = $"{run.Id}:RunCancelRequested",
            RunId = run.Id,
        };
        return await PublishAsync(RabbitMqSettings.ControlExchange, string.Empty, mandatory: false, "RunCancelRequested", run.Id, run.CorrelationId, JsonSerializer.SerializeToUtf8Bytes(message), cancellationToken).ConfigureAwait(false);
    }

    private async Task<PublishOutcome> PublishAsync(string exchange, string routingKey, bool mandatory, string type, Guid runId, string correlationId, byte[] body, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var channel = await ChannelAsync(cancellationToken).ConfigureAwait(false);
            var properties = new BasicProperties
            {
                MessageId = runId.ToString(),
                CorrelationId = correlationId,
                ContentType = "application/json",
                DeliveryMode = DeliveryModes.Persistent,
                Type = type,
                UserId = settings.User,
                Timestamp = new AmqpTimestamp(clock.GetUtcNow().ToUnixTimeSeconds()),
            };
            await channel.BasicPublishAsync(exchange, routingKey, mandatory, properties, body, cancellationToken).ConfigureAwait(false);
            return PublishOutcome.Published;
        }
        catch (PublishException exception)
        {
            MessagingLog.PublishRefused(logger, runId.ToString(), exception.IsReturn ? "returned" : "nacked");
            return PublishOutcome.Rejected;
        }
        catch (Exception exception) when (exception is BrokerUnreachableException or AlreadyClosedException or OperationInterruptedException or IOException or TimeoutException)
        {
            MessagingLog.BrokerUnavailable(logger, exception.GetType().Name);
            _channel = null;
            return PublishOutcome.Unavailable;
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<IChannel> ChannelAsync(CancellationToken cancellationToken)
    {
        if (_channel is { IsOpen: true } open)
        {
            return open;
        }

        var conn = await connection.GetAsync(cancellationToken).ConfigureAwait(false);
        _channel = await conn.CreateChannelAsync(new CreateChannelOptions(publisherConfirmationsEnabled: true, publisherConfirmationTrackingEnabled: true), cancellationToken).ConfigureAwait(false);
        return _channel;
    }
}

/// <summary>
/// Consumes worker events from <c>sandbox.events</c> (research R10, R16). A message is applied only
/// if the broker-verified user-id is <c>worker</c> and it matches its JSON Schema; anything else is
/// dropped and logged (<c>sandbox_message_refused</c>). Events are acked after they are applied;
/// application is idempotent (compare-and-set), so a redelivery changes nothing.
/// </summary>
public sealed class WorkerEventsConsumer(RabbitMqConnection connection, IServiceProvider services, ILogger<WorkerEventsConsumer> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var conn = await connection.GetAsync(stoppingToken).ConfigureAwait(false);
                await using var channel = await conn.CreateChannelAsync(cancellationToken: stoppingToken).ConfigureAwait(false);
                await channel.BasicQosAsync(0, 16, false, stoppingToken).ConfigureAwait(false);
                var consumer = new AsyncEventingBasicConsumer(channel);
                consumer.ReceivedAsync += async (_, delivery) =>
                {
                    await HandleAsync(delivery, stoppingToken).ConfigureAwait(false);
                    await channel.BasicAckAsync(delivery.DeliveryTag, multiple: false, stoppingToken).ConfigureAwait(false);
                };
                await channel.BasicConsumeAsync(RabbitMqSettings.EventsQueue, autoAck: false, consumer, stoppingToken).ConfigureAwait(false);
                while (channel.IsOpen && !stoppingToken.IsCancellationRequested)
                {
                    await Task.Delay(TimeSpan.FromSeconds(1), stoppingToken).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception) when (exception is BrokerUnreachableException or AlreadyClosedException or OperationInterruptedException or IOException or TimeoutException)
            {
                MessagingLog.BrokerUnavailable(logger, exception.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Validates and applies one event; public for the integration tests.</summary>
    public async Task HandleAsync(BasicDeliverEventArgs delivery, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(delivery);
        if (!string.Equals(delivery.BasicProperties.UserId, RabbitMqSettings.WorkerUser, StringComparison.Ordinal))
        {
            MessagingLog.MessageRefused(logger, "user-id", delivery.BasicProperties.Type ?? "-");
            return;
        }

        JsonElement message;
        try
        {
            using var document = JsonDocument.Parse(delivery.Body);
            message = document.RootElement.Clone();
        }
        catch (JsonException)
        {
            MessagingLog.MessageRefused(logger, "json", delivery.BasicProperties.Type ?? "-");
            return;
        }

        var type = message.TryGetProperty("eventType", out var t) ? t.GetString() ?? "-" : "-";
        if (type is not ("RunStarted" or "RunFinished") || !MessageSchemas.IsValid(type, message))
        {
            MessagingLog.MessageRefused(logger, "schema", type);
            return;
        }

        var runs = (SandboxRuns)services.GetService(typeof(SandboxRuns))!;
        if (type == "RunStarted")
        {
            var started = message.Deserialize<RunStarted>()!;
            await runs.ApplyStartedAsync(started.RunId, started.StartedAt, cancellationToken).ConfigureAwait(false);
            return;
        }

        var finished = message.Deserialize<RunFinished>()!;
        var status = RunStatuses.Parse(finished.Status)!.Value;
        var failure = FailureCodes.Parse(finished.FailureCode);
        var log = message.GetProperty("log").GetRawText();
        var result = message.TryGetProperty("result", out var r) && r.ValueKind == JsonValueKind.Object ? r.GetRawText() : null;
        await runs.ApplyFinishedAsync(finished.RunId, status, failure, finished.LimitReached, finished.FinishedAt, log, result, cancellationToken).ConfigureAwait(false);
        MessagingLog.RunFinished(logger, finished.RunId, finished.Status, finished.FailureCode ?? "-", finished.FinishedAt);
    }
}

/// <summary>
/// Consumes <c>sandbox.runs.expired</c>: jobs that waited 5 minutes in <c>sandbox.runs</c> without a
/// worker taking them, dead-lettered by the broker (research R6, FR-032). Each such run becomes
/// failed / <c>QUEUE_EXPIRED</c> and its quota is released. Only the orchestrator's own jobs (by
/// broker-verified user-id and schema) are applied.
/// </summary>
public sealed class ExpiredJobsConsumer(RabbitMqConnection connection, IServiceProvider services, ILogger<ExpiredJobsConsumer> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var conn = await connection.GetAsync(stoppingToken).ConfigureAwait(false);
                await using var channel = await conn.CreateChannelAsync(cancellationToken: stoppingToken).ConfigureAwait(false);
                await channel.BasicQosAsync(0, 16, false, stoppingToken).ConfigureAwait(false);
                var consumer = new AsyncEventingBasicConsumer(channel);
                consumer.ReceivedAsync += async (_, delivery) =>
                {
                    await HandleAsync(delivery, stoppingToken).ConfigureAwait(false);
                    await channel.BasicAckAsync(delivery.DeliveryTag, multiple: false, stoppingToken).ConfigureAwait(false);
                };
                await channel.BasicConsumeAsync(RabbitMqSettings.ExpiredQueue, autoAck: false, consumer, stoppingToken).ConfigureAwait(false);
                while (channel.IsOpen && !stoppingToken.IsCancellationRequested)
                {
                    await Task.Delay(TimeSpan.FromSeconds(1), stoppingToken).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception) when (exception is BrokerUnreachableException or AlreadyClosedException or OperationInterruptedException or IOException or TimeoutException)
            {
                MessagingLog.BrokerUnavailable(logger, exception.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Validates and applies one expired job; public for the integration tests.</summary>
    public async Task HandleAsync(BasicDeliverEventArgs delivery, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(delivery);
        if (!string.Equals(delivery.BasicProperties.UserId, RabbitMqSettings.OrchestratorUser, StringComparison.Ordinal))
        {
            MessagingLog.MessageRefused(logger, "user-id", "RunRequested");
            return;
        }

        RunRequested? job = null;
        try
        {
            using var document = JsonDocument.Parse(delivery.Body);
            if (MessageSchemas.IsValid("RunRequested", document.RootElement))
            {
                job = document.RootElement.Deserialize<RunRequested>();
            }
        }
        catch (JsonException)
        {
            job = null;
        }

        if (job is null)
        {
            MessagingLog.MessageRefused(logger, "schema", "RunRequested");
            return;
        }

        var runs = (SandboxRuns)services.GetService(typeof(SandboxRuns))!;
        if (await runs.ApplyExpiredAsync(job.RunId, cancellationToken).ConfigureAwait(false))
        {
            MessagingLog.RunExpired(logger, job.RunId);
        }
    }
}

/// <summary>Log lines of the orchestrator's messaging (FR-044): run IDs and outcomes, never scripts.</summary>
public static partial class MessagingLog
{
#pragma warning disable SYSLIB1015
    [LoggerMessage(Level = LogLevel.Warning, Message = "sandbox_publish_refused")]
    public static partial void PublishRefused(ILogger logger, string runId, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sandbox_broker_unavailable")]
    public static partial void BrokerUnavailable(ILogger logger, string error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sandbox_message_refused")]
    public static partial void MessageRefused(ILogger logger, string reason, string eventType);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sandbox_run_expired")]
    public static partial void RunExpired(ILogger logger, Guid runId);

    [LoggerMessage(Level = LogLevel.Information, Message = "api_sessions_expired")]
    public static partial void ApiSessionsExpired(ILogger logger, int count);

    [LoggerMessage(Level = LogLevel.Information, Message = "sandbox_run_finished")]
    public static partial void RunFinished(ILogger logger, Guid runId, string status, string failureCode, DateTimeOffset finishedAt);
#pragma warning restore SYSLIB1015
}
