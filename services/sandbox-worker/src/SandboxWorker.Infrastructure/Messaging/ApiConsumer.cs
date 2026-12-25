using System.Text.Encodings.Web;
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
/// <para>
/// Feature 018 (ADR-0018): worksheet sessions use the same queues. A worksheet query is acked at
/// once and answered from its own task, so a 30 s query holds no dispatch slot, and its cancel
/// (or another session's call) can arrive while it runs.
/// </para>
/// </summary>
public sealed class ApiConsumer(RabbitMqSettings settings, ApiSessions sessions, WorksheetSessions worksheets, TimeProvider clock, ILogger<ApiConsumer> logger) : BackgroundService
{
    // Worksheet answers carry up to 5 MB of text; non-ASCII stays UTF-8 rather than \uXXXX.
    private static readonly JsonSerializerOptions AnswerJson = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static readonly HashSet<string> Types = new(StringComparer.Ordinal)
    {
        "ApiSessionStartRequested", "ApiCallRequested", "ApiSessionEndRequested",
        "WorksheetSessionStartRequested", "WorksheetQueryRequested", "WorksheetQueryCancelRequested", "WorksheetSessionEndRequested",
    };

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
            await worksheets.EndAllAsync().ConfigureAwait(false);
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

                var worksheetsEnded = await worksheets.EndExpiredAsync().ConfigureAwait(false);
                if (worksheetsEnded > 0)
                {
                    WorksheetLog.SessionsExpired(logger, worksheetsEnded);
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
        // The delivery's body is only valid during this handler: copy what the answer needs.
        var request = new Request(delivery.BasicProperties.UserId, delivery.Body.ToArray(), delivery.BasicProperties.ReplyTo, delivery.BasicProperties.CorrelationId);
        if (IsWorksheetQuery(request.Body))
        {
            await AckAsync(channel, delivery.DeliveryTag, stoppingToken).ConfigureAwait(false);
            _ = Task.Run(() => AnswerAndReplyAsync(channel, request, stoppingToken), CancellationToken.None);
            return;
        }

        try
        {
            await AnswerAndReplyAsync(channel, request, stoppingToken).ConfigureAwait(false);
        }
        finally
        {
            await AckAsync(channel, delivery.DeliveryTag, stoppingToken).ConfigureAwait(false);
        }
    }

    private sealed record Request(string? UserId, byte[] Body, string? ReplyTo, string? CorrelationId);

    private static bool IsWorksheetQuery(byte[] body)
    {
        try
        {
            var reader = new Utf8JsonReader(body);
            if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
            {
                return false;
            }

            using var document = JsonDocument.Parse(body);
            return document.RootElement.TryGetProperty("eventType", out var type)
                && type.ValueKind == JsonValueKind.String
                && type.ValueEquals("WorksheetQueryRequested");
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private async Task AnswerAndReplyAsync(IChannel channel, Request request, CancellationToken stoppingToken)
    {
        try
        {
            var reply = await AnswerAsync(request.UserId, request.Body, stoppingToken).ConfigureAwait(false);
            if (reply is { } body && !string.IsNullOrEmpty(request.ReplyTo))
            {
                var properties = new BasicProperties
                {
                    CorrelationId = request.CorrelationId,
                    ContentType = "application/json",
                    Type = body.Type,
                    UserId = "worker",
                };
                await _publish.WaitAsync(stoppingToken).ConfigureAwait(false);
                try
                {
                    await channel.BasicPublishAsync(string.Empty, request.ReplyTo, mandatory: false, properties, body.Bytes, stoppingToken).ConfigureAwait(false);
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
        catch (OperationCanceledException)
        {
            // Stopping.
        }
    }

    private async Task AckAsync(IChannel channel, ulong deliveryTag, CancellationToken stoppingToken)
    {
        await _publish.WaitAsync(stoppingToken).ConfigureAwait(false);
        try
        {
            await channel.BasicAckAsync(deliveryTag, multiple: false, stoppingToken).ConfigureAwait(false);
        }
        finally
        {
            _publish.Release();
        }
    }

    /// <summary>The reply to a request (null for none: refused, or an end request).</summary>
    public Task<(string Type, byte[] Bytes)?> AnswerAsync(BasicDeliverEventArgs delivery, CancellationToken stoppingToken)
    {
        ArgumentNullException.ThrowIfNull(delivery);
        return AnswerAsync(delivery.BasicProperties.UserId, delivery.Body, stoppingToken);
    }

    private async Task<(string Type, byte[] Bytes)?> AnswerAsync(string? userId, ReadOnlyMemory<byte> body, CancellationToken stoppingToken)
    {
        if (!string.Equals(userId, RabbitMqSettings.OrchestratorUser, StringComparison.Ordinal))
        {
            WorkerLog.MessageRefused(logger, "user-id");
            return null;
        }

        JsonElement message;
        try
        {
            using var document = JsonDocument.Parse(body);
            message = document.RootElement.Clone();
        }
        catch (JsonException)
        {
            WorkerLog.MessageRefused(logger, "json");
            return null;
        }

        var type = message.TryGetProperty("eventType", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
        if (type is null || !Types.Contains(type) || !MessageSchemas.IsValid(type, message))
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

            case "WorksheetSessionStartRequested":
                return await StartWorksheetAsync(message.Deserialize<WorksheetSessionStartRequested>()!, stoppingToken).ConfigureAwait(false);

            case "WorksheetQueryRequested":
                {
                    var request = message.Deserialize<WorksheetQueryRequested>()!;
                    WorksheetOutcome outcome;
                    try
                    {
                        outcome = await worksheets.QueryAsync(request.SessionId, request.QueryId, request.Sql, stoppingToken).ConfigureAwait(false);
                    }
                    catch (Exception exception) when (exception is not OperationCanceledException)
                    {
                        WorkerLog.RunFailedUnexpectedly(logger, request.SessionId, exception.GetType().Name);
                        outcome = new WorksheetOutcome(null, new WorksheetFailure(WorksheetRunner.Error, "The sandbox couldn't run the query. Try again."), 0);
                    }

                    // Never the query text or values (FR-033): its length, fingerprint and outcome.
                    var fingerprint = WorksheetRunner.Fingerprint(request.Sql);
                    WorksheetLog.Query(logger, request.SessionId, request.QueryId, request.Sql.Length, fingerprint, outcome.OutcomeCode, outcome.Rows?.Rows.Count ?? 0, outcome.Rows?.Truncated ?? "none", outcome.ElapsedMs);
                    return ("WorksheetQueryAnswered", QueryAnswered(request, outcome, clock.GetUtcNow()));
                }

            case "WorksheetQueryCancelRequested":
                {
                    var request = message.Deserialize<WorksheetQueryCancelRequested>()!;
                    var running = worksheets.Cancel(request.SessionId, request.QueryId);
                    WorksheetLog.QueryCancel(logger, request.SessionId, request.QueryId, running);
                    return null;
                }

            case "WorksheetSessionEndRequested":
                {
                    var request = message.Deserialize<WorksheetSessionEndRequested>()!;
                    if (await worksheets.EndAsync(request.SessionId).ConfigureAwait(false))
                    {
                        WorksheetLog.SessionEnded(logger, request.SessionId, request.Reason);
                    }

                    return null;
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

    private async Task<(string Type, byte[] Bytes)?> StartWorksheetAsync(WorksheetSessionStartRequested request, CancellationToken stoppingToken)
    {
        var limits = request.Limits;
        WorksheetStartResult result;
        try
        {
            result = await worksheets.StartAsync(
                new WorksheetSessionStart(
                    request.SessionId,
                    request.Script,
                    request.ScriptSha256,
                    limits.LifetimeSeconds,
                    limits.ScriptSeconds,
                    new WorksheetLimits(limits.TimeoutMs, limits.MaxRows, limits.MaxBytes, limits.ConcurrentPerUser)),
                stoppingToken).ConfigureAwait(false);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            WorkerLog.RunFailedUnexpectedly(logger, request.SessionId, exception.GetType().Name);
            result = WorksheetStartResult.Failed("The sandbox couldn't start the session. Try again.");
        }

        WorksheetLog.SessionStarted(logger, request.SessionId, result.Ready ? "ready" : "failed");
        return ("WorksheetSessionStarted", WorksheetStarted(request, settings.WorkerId, result, clock.GetUtcNow()));
    }

    /// <summary>The WorksheetSessionStarted body; public for the contract tests.</summary>
    public static byte[] WorksheetStarted(WorksheetSessionStartRequested request, string workerId, WorksheetStartResult result, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(result);
        return JsonSerializer.SerializeToUtf8Bytes(new WorksheetSessionStarted
        {
            EventId = Guid.CreateVersion7(),
            EventType = "WorksheetSessionStarted",
            EventVersion = 1,
            OccurredAt = now,
            CorrelationId = request.CorrelationId,
            ProjectId = request.ProjectId,
            IdempotencyKey = $"{request.SessionId}:WorksheetSessionStarted",
            SessionId = request.SessionId,
            WorkerId = workerId,
            Status = result.Ready ? "ready" : "failed",
            FailureMessage = result.FailureMessage is { } failure && failure.Length > 2000 ? failure[..2000] : result.FailureMessage,
            Tables = [.. result.Tables.Select(table => new WorksheetTable
            {
                Name = table.Name,
                Columns = [.. table.Columns.Select(c => new WorksheetColumn { Name = c.Name, Type = c.Type })],
            })],
        }, AnswerJson);
    }

    /// <summary>The WorksheetQueryAnswered body; public for the contract tests.</summary>
    public static byte[] QueryAnswered(WorksheetQueryRequested request, WorksheetOutcome outcome, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(outcome);
        return JsonSerializer.SerializeToUtf8Bytes(new WorksheetQueryAnswered
        {
            EventId = Guid.CreateVersion7(),
            EventType = "WorksheetQueryAnswered",
            EventVersion = 1,
            OccurredAt = now,
            CorrelationId = request.CorrelationId,
            ProjectId = request.ProjectId,
            IdempotencyKey = $"{request.QueryId}:WorksheetQueryAnswered",
            SessionId = request.SessionId,
            QueryId = request.QueryId,
            Status = outcome.Failure is null ? "ok" : "error",
            Result = outcome.Rows is { } rows
                ? new WorksheetResultData
                {
                    Columns = [.. rows.Columns.Select(c => new WorksheetColumn { Name = c.Name, Type = c.Type })],
                    Rows = [.. rows.Rows.Select(r => (IReadOnlyList<string>)[.. r.Select(v => v!)])],
                    RowCount = rows.Rows.Count,
                    Truncated = rows.Truncated,
                }
                : null,
            Error = outcome.Failure is { } failure
                ? new WorksheetErrorData
                {
                    Code = failure.Code,
                    Message = failure.Message.Length > 2000 ? failure.Message[..2000] : failure.Message,
                    Position = failure.Position is { } p ? new WorksheetPosition { Offset = p.Offset, Line = p.Line, Column = p.Column } : null,
                }
                : null,
            ElapsedMs = (int)Math.Min(outcome.ElapsedMs, int.MaxValue),
        }, AnswerJson);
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

/// <summary>Log lines of worksheet sessions (feature 018): IDs, outcomes, counts, times and a fingerprint; never SQL text or values (FR-033).</summary>
public static partial class WorksheetLog
{
#pragma warning disable SYSLIB1015
    [LoggerMessage(Level = LogLevel.Information, Message = "worksheet_session_started")]
    public static partial void SessionStarted(ILogger logger, Guid sessionId, string status);

    [LoggerMessage(Level = LogLevel.Information, Message = "worksheet_session_ended")]
    public static partial void SessionEnded(ILogger logger, Guid sessionId, string reason);

    [LoggerMessage(Level = LogLevel.Information, Message = "worksheet_sessions_expired")]
    public static partial void SessionsExpired(ILogger logger, int count);

    [LoggerMessage(Level = LogLevel.Information, Message = "worksheet_query")]
    public static partial void Query(ILogger logger, Guid sessionId, Guid queryId, int length, string sha256, string outcome, int rows, string truncated, long elapsedMs);

    [LoggerMessage(Level = LogLevel.Information, Message = "worksheet_query_cancel")]
    public static partial void QueryCancel(ILogger logger, Guid sessionId, Guid queryId, bool running);
#pragma warning restore SYSLIB1015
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
