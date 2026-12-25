using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;
using SchemaForge.Contracts.SandboxMessages;

namespace SandboxOrchestrator.Infrastructure.Messaging;

/// <summary>
/// Worksheet sessions over the API sessions' request/reply (feature 018, ADR-0018): starts go to
/// <c>start</c>, queries, cancels and ends to the session's worker. Only the query's ID, SQL and
/// session ID are sent; the worker's limits were fixed at the start.
/// </summary>
public sealed partial class RabbitMqApiBroker
{
    public async Task<(BrokerOutcome Outcome, WorksheetStartReply? Reply)> StartWorksheetAsync(Guid sessionId, OwnerId owner, Guid projectId, int revision, string script, WorksheetLimits limits, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(limits);
        var message = new WorksheetSessionStartRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "WorksheetSessionStartRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = Clip(correlationId),
            ProjectId = projectId,
            IdempotencyKey = $"{sessionId}:WorksheetSessionStartRequested",
            SessionId = sessionId,
            OwnerId = owner.Value,
            Revision = revision,
            Script = script,
            ScriptSha256 = ApiSessions.Sha256(script),
            Limits = new WorksheetStartLimits
            {
                LifetimeSeconds = (int)limits.Lifetime.TotalSeconds,
                ScriptSeconds = limits.ScriptSeconds,
                TimeoutMs = limits.TimeoutMs,
                MaxRows = limits.MaxRows,
                MaxBytes = limits.MaxBytes,
                ConcurrentPerUser = limits.ConcurrentPerUser,
            },
        };
        var (outcome, reply) = await RequestAsync("start", "WorksheetSessionStartRequested", JsonSerializer.SerializeToUtf8Bytes(message), "WorksheetSessionStarted", limits.StartWait, cancellationToken).ConfigureAwait(false);
        if (outcome != BrokerOutcome.Answered)
        {
            return (outcome == BrokerOutcome.Gone ? BrokerOutcome.Unavailable : outcome, null);
        }

        var started = reply.Deserialize<WorksheetSessionStarted>()!;
        if (started.SessionId != sessionId)
        {
            return (BrokerOutcome.Unavailable, null);
        }

        return (BrokerOutcome.Answered, new WorksheetStartReply(
            started.WorkerId,
            string.Equals(started.Status, "ready", StringComparison.Ordinal),
            started.FailureMessage,
            [.. started.Tables.Select(t => new WorksheetTableInfo(t.Name, [.. t.Columns.Select(c => new WorksheetColumnInfo(c.Name, c.Type))]))]));
    }

    public async Task<(BrokerOutcome Outcome, WorksheetQueryReply? Reply)> QueryAsync(WorksheetSession session, Guid queryId, string sql, WorksheetLimits limits, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(limits);
        var message = new WorksheetQueryRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "WorksheetQueryRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = Clip(correlationId),
            ProjectId = session.ProjectId,
            IdempotencyKey = $"{queryId}:WorksheetQueryRequested",
            SessionId = session.Id,
            QueryId = queryId,
            Sql = sql,
        };
        var (outcome, reply) = await RequestAsync(RoutingKey(session.WorkerId), "WorksheetQueryRequested", JsonSerializer.SerializeToUtf8Bytes(message), "WorksheetQueryAnswered", limits.QueryWait, cancellationToken).ConfigureAwait(false);
        if (outcome != BrokerOutcome.Answered)
        {
            return (outcome, null);
        }

        var answered = reply.Deserialize<WorksheetQueryAnswered>()!;
        if (answered.QueryId != queryId)
        {
            return (BrokerOutcome.Unavailable, null);
        }

        return (BrokerOutcome.Answered, ToReply(answered));
    }

    /// <summary>The worker's answer as the application's reply; public for tests.</summary>
    public static WorksheetQueryReply? ToReply(WorksheetQueryAnswered answered)
    {
        ArgumentNullException.ThrowIfNull(answered);
        if (answered.Status == "ok" && answered.Result is { } result)
        {
            return new WorksheetQueryReply(
                new WorksheetRowsReply([.. result.Columns.Select(c => new WorksheetColumnInfo(c.Name, c.Type))], [.. result.Rows.Select(r => (IReadOnlyList<string?>)[.. r])], result.RowCount, result.Truncated),
                null,
                answered.ElapsedMs);
        }

        return answered.Error is { } error
            ? new WorksheetQueryReply(null, new WorksheetErrorReply(error.Code, error.Message, error.Position is { } p ? new WorksheetPositionInfo(p.Offset, p.Line, p.Column) : null), answered.ElapsedMs)
            : null;
    }

    public async Task CancelQueryAsync(WorksheetSession session, Guid queryId, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        var message = new WorksheetQueryCancelRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "WorksheetQueryCancelRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = Clip(correlationId),
            ProjectId = session.ProjectId,
            IdempotencyKey = $"{queryId}:WorksheetQueryCancelRequested",
            SessionId = session.Id,
            QueryId = queryId,
        };
        _ = await PublishAsync(RoutingKey(session.WorkerId), "WorksheetQueryCancelRequested", JsonSerializer.SerializeToUtf8Bytes(message), null, mandatory: false, cancellationToken).ConfigureAwait(false);
    }

    public async Task EndWorksheetAsync(WorksheetSession session, ApiEndReason reason, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        var message = new WorksheetSessionEndRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "WorksheetSessionEndRequested",
            EventVersion = 1,
            OccurredAt = clock.GetUtcNow(),
            CorrelationId = Clip(correlationId),
            ProjectId = session.ProjectId,
            IdempotencyKey = $"{session.Id}:WorksheetSessionEndRequested",
            SessionId = session.Id,
            Reason = reason == ApiEndReason.Expired ? "expired" : "closed",
        };
        _ = await PublishAsync(RoutingKey(session.WorkerId), "WorksheetSessionEndRequested", JsonSerializer.SerializeToUtf8Bytes(message), null, mandatory: false, cancellationToken).ConfigureAwait(false);
    }
}

/// <summary>Ends expired worksheet sessions every 30 s (feature 018, spec FR-004).</summary>
public sealed class WorksheetSessionReaper(IServiceProvider services, TimeProvider clock, ILogger<WorksheetSessionReaper> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(ApiSessionReaper.Interval, clock, stoppingToken).ConfigureAwait(false);
                var sessions = (WorksheetSessions)services.GetService(typeof(WorksheetSessions))!;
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
                MessagingLog.BrokerUnavailable(logger, exception.GetType().Name);
            }
        }
    }
}
