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

/// <summary>
/// Feature 013 (ADR-0017): API-session requests. Start requests come from the shared
/// <c>sandbox.api.start</c> queue; calls and end requests from this worker's own exclusive queue
/// <c>sandbox.api.worker-&lt;SF_WORKER_ID&gt;</c>, bound to <c>sandbox.api</c> with routing key
/// <c>worker-&lt;id&gt;</c>. A request counts only if its broker-verified user-id is
/// <c>orchestrator</c> and it matches its JSON Schema. Replies go to the request's
/// <c>reply-to</c> (RabbitMQ direct reply-to) with user-id <c>worker</c>. Expired sessions are
/// ended every 15 s, and every session ends when the worker stops.
/// </summary>
public sealed class ApiConsumer(RabbitMqSettings settings, ApiSessions sessions, TimeProvider clock, ILogger<ApiConsumer> logger) : BackgroundService
{
    // Replies and acks share the channel; deliveries are dispatched 4 at a time.
    private readonly SemaphoreSlim _publish = new(1, 1);

    public const string Exchange = "sandbox.api";
    public const string StartQueue = "sandbox.api.start";

    /// <summary>How often expired sessions are ended (spec SC-004).</summary>
    public static readonly TimeSpan ReapInterval = TimeSpan.FromSeconds(15);

    public static string QueueName(string workerId) => $"{Exchange}.worker-{workerId}";

    public static string RoutingKey(string workerId) => $"worker-{workerId}";

    public override void Dispose()
    {
        _publish.Dispose();
        base.Dispose();
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var reaper = ReapAsync(stoppingToken);
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    var factory = settings.Factory();
                    factory.ConsumerDispatchConcurrency = 4;
                    await using var connection = await factory.CreateConnectionAsync(stoppingToken).ConfigureAwait(false);
                    await using var channel = await connection.CreateChannelAsync(cancellationToken: stoppingToken).ConfigureAwait(false);
                    await channel.BasicQosAsync(0, 8, false, stoppingToken).ConfigureAwait(false);
                    var queue = QueueName(settings.WorkerId);
                    await channel.QueueDeclareAsync(queue, durable: false, exclusive: true, autoDelete: true, arguments: null, cancellationToken: stoppingToken).ConfigureAwait(false);
                    await channel.QueueBindAsync(queue, Exchange, RoutingKey(settings.WorkerId), cancellationToken: stoppingToken).ConfigureAwait(false);
                    var consumer = new AsyncEventingBasicConsumer(channel);
                    consumer.ReceivedAsync += (_, delivery) => HandleAsync(channel, delivery, stoppingToken);
                    await channel.BasicConsumeAsync(StartQueue, autoAck: false, consumer, stoppingToken).ConfigureAwait(false);
                    await channel.BasicConsumeAsync(queue, autoAck: false, consumer, stoppingToken).ConfigureAwait(false);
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
        finally
        {
            await sessions.EndAllAsync().ConfigureAwait(false);
            try
            {
                await reaper.ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                // Stopping.
            }
        }
    }

    private async Task ReapAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            await Task.Delay(ReapInterval, clock, stoppingToken).ConfigureAwait(false);
            try
            {
                var ended = await sessions.EndExpiredAsync().ConfigureAwait(false);
                if (ended > 0)
                {
                    ApiLog.SessionsExpired(logger, ended);
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                WorkerLog.SweepFailed(logger, exception.GetType().Name);
            }
        }
    }

    /// <summary>Validates, answers and acks one request; public for tests.</summary>
    public async Task HandleAsync(IChannel channel, BasicDeliverEventArgs delivery, CancellationToken stoppingToken)
    {
        ArgumentNullException.ThrowIfNull(channel);
        ArgumentNullException.ThrowIfNull(delivery);
        try
        {
            var reply = await AnswerAsync(delivery, stoppingToken).ConfigureAwait(false);
            if (reply is { } body && !string.IsNullOrEmpty(delivery.BasicProperties.ReplyTo))
            {
                var properties = new BasicProperties
                {
                    CorrelationId = delivery.BasicProperties.CorrelationId,
                    ContentType = "application/json",
                    Type = body.Type,
                    UserId = "worker",
                };
                await _publish.WaitAsync(stoppingToken).ConfigureAwait(false);
                try
                {
                    await channel.BasicPublishAsync(string.Empty, delivery.BasicProperties.ReplyTo, mandatory: false, properties, body.Bytes, stoppingToken).ConfigureAwait(false);
                }
                finally
                {
                    _publish.Release();
                }
            }
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            WorkerLog.RunFailedUnexpectedly(logger, Guid.Empty, exception.GetType().Name);
        }
        finally
        {
            await _publish.WaitAsync(stoppingToken).ConfigureAwait(false);
            try
            {
                await channel.BasicAckAsync(delivery.DeliveryTag, multiple: false, stoppingToken).ConfigureAwait(false);
            }
            finally
            {
                _publish.Release();
            }
        }
    }

    /// <summary>The reply to a request (null for none: refused, or an end request).</summary>
    public async Task<(string Type, byte[] Bytes)?> AnswerAsync(BasicDeliverEventArgs delivery, CancellationToken stoppingToken)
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

        var type = message.TryGetProperty("eventType", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
        if (type is not ("ApiSessionStartRequested" or "ApiCallRequested" or "ApiSessionEndRequested") || !MessageSchemas.IsValid(type, message))
        {
            WorkerLog.MessageRefused(logger, "schema");
            return null;
        }

        switch (type)
        {
            case "ApiSessionStartRequested":
                {
                    var request = message.Deserialize<ApiSessionStartRequested>()!;
                    var limits = request.Limits;
                    ApiStartResult result;
                    try
                    {
                        result = await sessions.StartAsync(
                        new ApiSessionStart(
                            request.SessionId,
                            request.Script,
                            request.ScriptSha256,
                            limits.LifetimeSeconds,
                            limits.ScriptSeconds,
                            limits.StatementTimeoutMs,
                            new ApiLimits(limits.MaxRows, limits.MaxResponseBytes, limits.MaxRequestBytes)),
                        stoppingToken).ConfigureAwait(false);
                    }
                    catch (Exception exception) when (exception is not OperationCanceledException)
                    {
                        WorkerLog.RunFailedUnexpectedly(logger, request.SessionId, exception.GetType().Name);
                        result = ApiStartResult.Failed("The sandbox couldn't start the session. Try again.");
                    }

                    ApiLog.SessionStarted(logger, request.SessionId, result.Ready ? "ready" : "failed");
                    return ("ApiSessionStarted", Started(request, settings.WorkerId, result, clock.GetUtcNow()));
                }

            case "ApiCallRequested":
                {
                    var request = message.Deserialize<ApiCallRequested>()!;
                    var call = new ApiCall(request.Method, request.Table, request.Key, [.. request.Query.Select(p => new KeyValuePair<string, string>(p.Name, p.Value))], request.Body);
                    var (answer, elapsed) = await sessions.CallAsync(request.SessionId, call, stoppingToken).ConfigureAwait(false);
                    ApiLog.Call(logger, request.SessionId, request.Method, answer.Status, elapsed);
                    return ("ApiCallAnswered", Answered(request, answer, elapsed, clock.GetUtcNow()));
                }

            default:
                {
                    var request = message.Deserialize<ApiSessionEndRequested>()!;
                    if (await sessions.EndAsync(request.SessionId).ConfigureAwait(false))
                    {
                        ApiLog.SessionEnded(logger, request.SessionId, request.Reason);
                    }

                    return null;
                }
        }
    }

    /// <summary>The ApiSessionStarted body; public for the contract tests.</summary>
    public static byte[] Started(ApiSessionStartRequested request, string workerId, ApiStartResult result, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(result);
        return JsonSerializer.SerializeToUtf8Bytes(new ApiSessionStarted
        {
            EventId = Guid.CreateVersion7(),
            EventType = "ApiSessionStarted",
            EventVersion = 1,
            OccurredAt = now,
            CorrelationId = request.CorrelationId,
            ProjectId = request.ProjectId,
            IdempotencyKey = $"{request.SessionId}:ApiSessionStarted",
            SessionId = request.SessionId,
            WorkerId = workerId,
            Status = result.Ready ? "ready" : "failed",
            FailureMessage = result.FailureMessage is { } failure && failure.Length > 2000 ? failure[..2000] : result.FailureMessage,
            Tables = [.. result.Tables.Select(table => new ApiCatalogTable
            {
                Schema = table.Schema,
                Name = table.Name,
                Path = table.Path,
                Columns = [.. table.Columns.Select(c => new ApiCatalogColumn { Name = c.Name, Type = c.Type, Nullable = c.Nullable, Generated = c.Generated })],
                PrimaryKey = table.PrimaryKey,
            })],
        });
    }

    /// <summary>The ApiCallAnswered body; public for the contract tests.</summary>
    public static byte[] Answered(ApiCallRequested request, ApiAnswer answer, long elapsedMs, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(answer);
        return JsonSerializer.SerializeToUtf8Bytes(new ApiCallAnswered
        {
            EventId = Guid.CreateVersion7(),
            EventType = "ApiCallAnswered",
            EventVersion = 1,
            OccurredAt = now,
            CorrelationId = request.CorrelationId,
            ProjectId = request.ProjectId,
            IdempotencyKey = $"{request.CallId}:ApiCallAnswered",
            SessionId = request.SessionId,
            CallId = request.CallId,
            Status = answer.Status,
            Body = answer.Body,
            ElapsedMs = (int)Math.Min(elapsedMs, int.MaxValue),
        });
    }
}

/// <summary>Log lines of API sessions (feature 013): IDs, statuses and times, never values, bodies or SQL.</summary>
public static partial class ApiLog
{
#pragma warning disable SYSLIB1015
    [LoggerMessage(Level = LogLevel.Information, Message = "api_session_started")]
    public static partial void SessionStarted(ILogger logger, Guid sessionId, string status);

    [LoggerMessage(Level = LogLevel.Information, Message = "api_session_ended")]
    public static partial void SessionEnded(ILogger logger, Guid sessionId, string reason);

    [LoggerMessage(Level = LogLevel.Information, Message = "api_sessions_expired")]
    public static partial void SessionsExpired(ILogger logger, int count);

    [LoggerMessage(Level = LogLevel.Information, Message = "api_call")]
    public static partial void Call(ILogger logger, Guid sessionId, string method, int status, long elapsedMs);
#pragma warning restore SYSLIB1015
}
