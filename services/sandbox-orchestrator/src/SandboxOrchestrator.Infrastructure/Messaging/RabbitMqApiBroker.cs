using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;
using RabbitMQ.Client.Exceptions;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;
using SchemaForge.Contracts.SandboxMessages;

namespace SandboxOrchestrator.Infrastructure.Messaging;

/// <summary>
/// Request/reply with the workers over RabbitMQ direct reply-to (feature 013, ADR-0017). One
/// channel consumes <c>amq.rabbitmq.reply-to</c> and publishes to <c>sandbox.api</c> with
/// publisher confirms: start requests with routing key <c>start</c>, calls and end requests with
/// <c>worker-&lt;id&gt;</c>. A mandatory publish that comes back means no worker queue: the
/// session's worker is gone. Worksheet sessions (feature 018) use the same exchange and queues.
/// A reply counts only if its broker-verified user-id is <c>worker</c>
/// and it matches its JSON Schema.
/// </summary>
public sealed partial class RabbitMqApiBroker(RabbitMqConnection connection, RabbitMqSettings settings, TimeProvider clock, ILogger<RabbitMqApiBroker> logger) : IApiBroker, IWorksheetBroker, IAsyncDisposable
{
    public const string Exchange = "sandbox.api";
    private const string ReplyTo = "amq.rabbitmq.reply-to";

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly ConcurrentDictionary<string, TaskCompletionSource<JsonElement>> _pending = new(StringComparer.Ordinal);
    private IChannel? _channel;

    public async Task<(BrokerOutcome Outcome, ApiStartReply? Reply)> StartAsync(Guid sessionId, OwnerId owner, Guid projectId, int revision, string script, ApiSessionLimits limits, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(limits);
        var message = new ApiSessionStartRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "ApiSessionStartRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = Clip(correlationId),
            ProjectId = projectId,
            IdempotencyKey = $"{sessionId}:ApiSessionStartRequested",
            SessionId = sessionId,
            OwnerId = owner.Value,
            Revision = revision,
            Script = script,
            ScriptSha256 = ApiSessions.Sha256(script),
            Limits = new ApiStartLimits
            {
                LifetimeSeconds = (int)limits.Lifetime.TotalSeconds,
                ScriptSeconds = limits.ScriptSeconds,
                StatementTimeoutMs = limits.RequestTimeoutMs,
                MaxRows = limits.MaxRows,
                MaxResponseBytes = limits.MaxResponseBytes,
                MaxRequestBytes = limits.MaxRequestBytes,
            },
        };
        var (outcome, reply) = await RequestAsync("start", "ApiSessionStartRequested", JsonSerializer.SerializeToUtf8Bytes(message), "ApiSessionStarted", limits.StartWait, cancellationToken).ConfigureAwait(false);
        if (outcome != BrokerOutcome.Answered)
        {
            return (outcome == BrokerOutcome.Gone ? BrokerOutcome.Unavailable : outcome, null);
        }

        var started = reply.Deserialize<ApiSessionStarted>()!;
        if (started.SessionId != sessionId)
        {
            return (BrokerOutcome.Unavailable, null);
        }

        return (BrokerOutcome.Answered, new ApiStartReply(
            started.WorkerId,
            string.Equals(started.Status, "ready", StringComparison.Ordinal),
            started.FailureMessage,
            [.. started.Tables.Select(t => new ApiTableInfo(t.Schema, t.Name, t.Path, [.. t.Columns.Select(c => new ApiColumnInfo(c.Name, c.Type, c.Nullable, c.Generated))], t.PrimaryKey))]));
    }

    public async Task<(BrokerOutcome Outcome, ApiCallReply? Reply)> CallAsync(ApiSession session, ApiCallRequest request, ApiSessionLimits limits, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(limits);
        var call = request;
        var callId = Guid.CreateVersion7();
        var message = new ApiCallRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "ApiCallRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = Clip(correlationId),
            ProjectId = session.ProjectId,
            IdempotencyKey = $"{callId}:ApiCallRequested",
            SessionId = session.Id,
            CallId = callId,
            Method = call.Method,
            Table = call.Table,
            Key = call.Key,
            Query = [.. call.Query.Select(p => new ApiQueryParam { Name = p.Key, Value = p.Value })],
            Body = call.Body,
        };
        var (outcome, reply) = await RequestAsync(RoutingKey(session.WorkerId), "ApiCallRequested", JsonSerializer.SerializeToUtf8Bytes(message), "ApiCallAnswered", limits.CallWait, cancellationToken).ConfigureAwait(false);
        if (outcome != BrokerOutcome.Answered)
        {
            return (outcome, null);
        }

        var answered = reply.Deserialize<ApiCallAnswered>()!;
        return answered.CallId == callId
            ? (BrokerOutcome.Answered, new ApiCallReply(answered.Status, answered.Body, answered.ElapsedMs))
            : (BrokerOutcome.Unavailable, null);
    }

    public async Task EndAsync(ApiSession session, ApiEndReason reason, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        var message = new ApiSessionEndRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "ApiSessionEndRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = Clip(correlationId),
            ProjectId = session.ProjectId,
            IdempotencyKey = $"{session.Id}:ApiSessionEndRequested",
            SessionId = session.Id,
            Reason = reason == ApiEndReason.Expired ? "expired" : "closed",
        };
        // Not mandatory: a worker that is gone has dropped the session already (its sweeper).
        _ = await PublishAsync(RoutingKey(session.WorkerId), "ApiSessionEndRequested", JsonSerializer.SerializeToUtf8Bytes(message), null, mandatory: false, cancellationToken).ConfigureAwait(false);
    }

    public static string RoutingKey(string workerId) => $"worker-{workerId}";

    private async Task<(BrokerOutcome Outcome, JsonElement Reply)> RequestAsync(string routingKey, string type, byte[] body, string replyType, TimeSpan wait, CancellationToken cancellationToken)
    {
        var id = Guid.CreateVersion7().ToString();
        var reply = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[id] = reply;
        try
        {
            var published = await PublishAsync(routingKey, type, body, id, mandatory: true, cancellationToken).ConfigureAwait(false);
            if (published != BrokerOutcome.Answered)
            {
                return (published, default);
            }

            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(wait);
            try
            {
                var message = await reply.Task.WaitAsync(timeout.Token).ConfigureAwait(false);
                var actual = message.TryGetProperty("eventType", out var t) ? t.GetString() : null;
                return string.Equals(actual, replyType, StringComparison.Ordinal) ? (BrokerOutcome.Answered, message) : (BrokerOutcome.Unavailable, default);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                return (BrokerOutcome.Timeout, default);
            }
        }
        finally
        {
            _pending.TryRemove(id, out _);
        }
    }

    /// <summary>Publishes on the reply channel; Answered means "confirmed".</summary>
    private async Task<BrokerOutcome> PublishAsync(string routingKey, string type, byte[] body, string? correlation, bool mandatory, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var channel = await ChannelAsync(cancellationToken).ConfigureAwait(false);
            var properties = new BasicProperties
            {
                MessageId = Guid.CreateVersion7().ToString(),
                CorrelationId = correlation,
                ReplyTo = correlation is null ? null : ReplyTo,
                ContentType = "application/json",
                Type = type,
                UserId = settings.User,
                Timestamp = new AmqpTimestamp(clock.GetUtcNow().ToUnixTimeSeconds()),
            };
            await channel.BasicPublishAsync(Exchange, routingKey, mandatory, properties, body, cancellationToken).ConfigureAwait(false);
            return BrokerOutcome.Answered;
        }
        catch (PublishException exception)
        {
            MessagingLog.PublishRefused(logger, type, exception.IsReturn ? "returned" : "nacked");
            return exception.IsReturn ? BrokerOutcome.Gone : BrokerOutcome.Busy;
        }
        catch (Exception exception) when (exception is BrokerUnreachableException or AlreadyClosedException or OperationInterruptedException or IOException or TimeoutException)
        {
            MessagingLog.BrokerUnavailable(logger, exception.GetType().Name);
            _channel = null;
            return BrokerOutcome.Unavailable;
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
        var channel = await conn.CreateChannelAsync(new CreateChannelOptions(publisherConfirmationsEnabled: true, publisherConfirmationTrackingEnabled: true), cancellationToken).ConfigureAwait(false);
        var consumer = new AsyncEventingBasicConsumer(channel);
        consumer.ReceivedAsync += (_, delivery) =>
        {
            Deliver(delivery);
            return Task.CompletedTask;
        };
        await channel.BasicConsumeAsync(ReplyTo, autoAck: true, consumer, cancellationToken).ConfigureAwait(false);
        _channel = channel;
        return channel;
    }

    /// <summary>Validates one reply and completes its request; public for tests.</summary>
    public bool Deliver(BasicDeliverEventArgs delivery)
    {
        ArgumentNullException.ThrowIfNull(delivery);
        if (!string.Equals(delivery.BasicProperties.UserId, RabbitMqSettings.WorkerUser, StringComparison.Ordinal))
        {
            MessagingLog.MessageRefused(logger, "user-id", delivery.BasicProperties.Type ?? "-");
            return false;
        }

        try
        {
            using var document = JsonDocument.Parse(delivery.Body);
            var message = document.RootElement.Clone();
            var type = message.TryGetProperty("eventType", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
            if (type is not ("ApiSessionStarted" or "ApiCallAnswered" or "WorksheetSessionStarted" or "WorksheetQueryAnswered") || !MessageSchemas.IsValid(type, message))
            {
                MessagingLog.MessageRefused(logger, "schema", type ?? "-");
                return false;
            }

            return delivery.BasicProperties.CorrelationId is { } id && _pending.TryGetValue(id, out var pending) && pending.TrySetResult(message);
        }
        catch (JsonException)
        {
            MessagingLog.MessageRefused(logger, "json", delivery.BasicProperties.Type ?? "-");
            return false;
        }
    }

    private static string Clip(string value) => value.Length <= 64 ? value : value[..64];

    public async ValueTask DisposeAsync()
    {
        if (_channel is not null)
        {
            await _channel.DisposeAsync().ConfigureAwait(false);
        }

        _gate.Dispose();
    }
}

/// <summary>Ends expired API sessions every 30 s (feature 013, spec FR-004).</summary>
public sealed class ApiSessionReaper(IServiceProvider services, TimeProvider clock, ILogger<ApiSessionReaper> logger) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromSeconds(30);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(Interval, clock, stoppingToken).ConfigureAwait(false);
                var sessions = (ApiSessions)services.GetService(typeof(ApiSessions))!;
                var ended = await sessions.ExpireDueAsync(stoppingToken).ConfigureAwait(false);
                if (ended > 0)
                {
                    MessagingLog.ApiSessionsExpired(logger, ended);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // Redis or the broker is down: the worker's own expiry still drops the databases.
                MessagingLog.BrokerUnavailable(logger, exception.GetType().Name);
            }
        }
    }
}
