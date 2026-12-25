using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Application;

/// <summary>One issue of the engine's analysis (schema-engine.v1.yaml SqlIssue).</summary>
public sealed record SqlIssueInfo(string Reason, string Message, WorksheetPositionInfo? Position);

/// <summary>A position in the query: 0-based offset, 1-based line and column, in UTF-16 code units.</summary>
public sealed record WorksheetPositionInfo(int Offset, int Line, int Column);

public enum SqlAnalysisOutcome
{
    Allowed,
    Refused,
    TooLarge,
    Unavailable,
}

/// <summary>The engine's answer to <c>POST /api/v1/sql/analyze</c>.</summary>
public sealed record SqlAnalysisResult(SqlAnalysisOutcome Outcome, IReadOnlyList<SqlIssueInfo> Issues)
{
    public static SqlAnalysisResult Of(SqlAnalysisOutcome outcome) => new(outcome, []);
}

/// <summary>The query gate (feature 018, FR-010 – FR-012): the schema engine's analysis, never execution.</summary>
public interface ISqlGate
{
    Task<SqlAnalysisResult> AnalyzeAsync(string sql, IReadOnlyList<string> tables, string correlationId, CancellationToken cancellationToken);
}

/// <summary>The worker's answer to a worksheet start.</summary>
public sealed record WorksheetStartReply(string WorkerId, bool Ready, string? FailureMessage, IReadOnlyList<WorksheetTableInfo> Tables);

/// <summary>A query's rows as the worker sent them.</summary>
public sealed record WorksheetRowsReply(IReadOnlyList<WorksheetColumnInfo> Columns, IReadOnlyList<IReadOnlyList<string?>> Rows, int RowCount, string? Truncated);

/// <summary>A query's failure as the worker sent it (after its sanitiser).</summary>
public sealed record WorksheetErrorReply(string Code, string Message, WorksheetPositionInfo? Position);

/// <summary>The worker's answer to a query: rows or an error, and the elapsed time.</summary>
public sealed record WorksheetQueryReply(WorksheetRowsReply? Rows, WorksheetErrorReply? Error, int ElapsedMs);

/// <summary>Request/reply with the workers for worksheet sessions (the same exchange as API sessions).</summary>
public interface IWorksheetBroker
{
    Task<(BrokerOutcome Outcome, WorksheetStartReply? Reply)> StartWorksheetAsync(Guid sessionId, OwnerId owner, Guid projectId, int revision, string script, WorksheetLimits limits, string correlationId, CancellationToken cancellationToken);

    Task<(BrokerOutcome Outcome, WorksheetQueryReply? Reply)> QueryAsync(WorksheetSession session, Guid queryId, string sql, WorksheetLimits limits, string correlationId, CancellationToken cancellationToken);

    /// <summary>Asks the session's worker to cancel the query (one-way).</summary>
    Task CancelQueryAsync(WorksheetSession session, Guid queryId, string correlationId, CancellationToken cancellationToken);

    /// <summary>Tells the session's worker to drop it now (one-way; the worker's own expiry is the backstop).</summary>
    Task EndWorksheetAsync(WorksheetSession session, ApiEndReason reason, string correlationId, CancellationToken cancellationToken);
}

/// <summary>Worksheet sessions, their quotas and the per-worker budget (Redis in the stack).</summary>
public interface IWorksheetStore
{
    /// <summary>Checks the active and hourly session limits and reserves the session in one atomic step.</summary>
    Task<WorksheetQuotaDecision> ReserveSessionAsync(OwnerId owner, Guid sessionId, DateTimeOffset now, WorksheetLimits limits, CancellationToken cancellationToken);

    /// <summary>Undoes the reservation of a session that never started.</summary>
    Task UnreserveSessionAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken);

    /// <summary>The session ended: it is no longer active (it stays counted for the hour).</summary>
    Task ReleaseSessionAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken);

    Task SaveAsync(WorksheetSession session, CancellationToken cancellationToken);

    Task<WorksheetSession?> GetAsync(Guid sessionId, CancellationToken cancellationToken);

    /// <summary>The IDs of the owner's active sessions.</summary>
    Task<IReadOnlyList<Guid>> ActiveAsync(OwnerId owner, CancellationToken cancellationToken);

    /// <summary>Sessions that haven't been marked ended and whose expiry has passed.</summary>
    Task<IReadOnlyList<Guid>> DueAsync(DateTimeOffset now, int max, CancellationToken cancellationToken);

    /// <summary>
    /// Checks the user's hourly queries, the user's running queries and the worker's running
    /// queries, and reserves the query in all three, in one atomic step. A refusal counts nothing.
    /// </summary>
    Task<WorksheetQuotaDecision> ReserveQueryAsync(OwnerId owner, string workerId, Guid queryId, DateTimeOffset now, WorksheetLimits limits, CancellationToken cancellationToken);

    /// <summary>The query finished: it no longer runs. <paramref name="uncount"/> also removes it from the hour (it never ran).</summary>
    Task ReleaseQueryAsync(OwnerId owner, string workerId, Guid queryId, bool uncount, CancellationToken cancellationToken);
}
