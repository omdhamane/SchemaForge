using System.Net;
using System.Text.Json;
using Microsoft.Kiota.Abstractions;
using Microsoft.Kiota.Abstractions.Authentication;
using Microsoft.Kiota.Abstractions.Serialization;
using Microsoft.Kiota.Http.HttpClientLibrary;
using Microsoft.Kiota.Http.HttpClientLibrary.Middleware.Options;
using SandboxOrchestrator.Application;
using SchemaForge.Contracts.ProjectsClient;
using SchemaForge.Contracts.SchemaEngineClient;
using SchemaForge.Contracts.SchemaEngineClient.Models;

namespace SandboxOrchestrator.Infrastructure.Upstreams;

/// <summary>
/// Where an upstream is and which per-start credential file the orchestrator reads for it
/// (ADR-0014). The file is read again on every call, so a restarted upstream's new token is used.
/// </summary>
public sealed record UpstreamSettings(Uri BaseUrl, string TokenFile, TimeSpan Timeout)
{
    public string Token() => File.ReadAllText(TokenFile).Trim();
}

/// <summary>Builds the request adapter both generated clients use, with an HttpClient that never follows redirects.</summary>
internal static class Adapters
{
    public static HttpClientRequestAdapter Create(HttpClient http, Uri baseUrl)
    {
        var adapter = new HttpClientRequestAdapter(new AnonymousAuthenticationProvider(), httpClient: http)
        {
            BaseUrl = baseUrl.ToString().TrimEnd('/'),
        };
        return adapter;
    }

    /// <summary>Sends <paramref name="request"/> and returns the raw response (Kiota's native response handler).</summary>
    public static async Task<HttpResponseMessage> SendRawAsync(IRequestAdapter adapter, RequestInformation request, CancellationToken cancellationToken)
    {
        var handler = new NativeResponseHandler();
        request.AddRequestOptions([new ResponseHandlerOption { ResponseHandler = handler }]);
        await adapter.SendNoContentAsync(request, cancellationToken: cancellationToken).ConfigureAwait(false);
        return (HttpResponseMessage)handler.Value!;
    }
}

/// <summary>
/// project-service through its generated Kiota client (III.4): the project, and a revision's
/// document read as the stored bytes. The user's own access token goes with every call, so
/// project-service checks the owner itself (IV.1, IV.2); the orchestrator's per-caller credential
/// is <c>X-SF-Service-Token</c>. Only these two reads are allowed for the orchestrator (ADR-0014 §4).
/// </summary>
public sealed class ProjectsGateway(HttpClient http, UpstreamSettings settings) : IProjects
{
    private readonly ProjectsApiClient _client = new(Adapters.Create(http, settings.BaseUrl));
    private readonly HttpClientRequestAdapter _adapter = Adapters.Create(http, settings.BaseUrl);

    public async Task<Upstream<ProjectInfo>> GetProjectAsync(Guid projectId, string accessToken, string correlationId, CancellationToken cancellationToken)
    {
        var request = _client.Api.V1.Projects[projectId.ToString()].ToGetRequestInformation(config => Headers(config.Headers, accessToken, correlationId));
        using var response = await SendAsync(request, cancellationToken).ConfigureAwait(false);
        if (response is null)
        {
            return Upstream.Failed<ProjectInfo>(UpstreamFailure.Unavailable);
        }

        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return Upstream.Failed<ProjectInfo>(UpstreamFailure.NotFound);
        }

        if (response.StatusCode != HttpStatusCode.OK)
        {
            return Upstream.Failed<ProjectInfo>(UpstreamFailure.Unavailable);
        }

        var body = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        var project = await KiotaJsonSerializer.DeserializeAsync(body, SchemaForge.Contracts.ProjectsClient.Models.Project.CreateFromDiscriminatorValue, cancellationToken).ConfigureAwait(false);
        return project is { Id: { } id, Archived: { } archived, LatestRevision: { } latest }
            ? Upstream.Of<ProjectInfo>(new ProjectInfo(id, archived, latest))
            : Upstream.Failed<ProjectInfo>(UpstreamFailure.Unavailable);
    }

    public async Task<Upstream<byte[]>> GetDocumentAsync(Guid projectId, int revision, string accessToken, string correlationId, CancellationToken cancellationToken)
    {
        var request = _client.Api.V1.Projects[projectId.ToString()].Revisions[revision].Document.ToGetRequestInformation(config => Headers(config.Headers, accessToken, correlationId));
        using var response = await SendAsync(request, cancellationToken).ConfigureAwait(false);
        if (response is null)
        {
            return Upstream.Failed<byte[]>(UpstreamFailure.Unavailable);
        }

        return response.StatusCode switch
        {
            HttpStatusCode.OK => Upstream.Of<byte[]>(await response.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false)),
            HttpStatusCode.NotFound => Upstream.Failed<byte[]>(UpstreamFailure.NotFound),
            _ => Upstream.Failed<byte[]>(UpstreamFailure.Unavailable),
        };
    }

    private void Headers(RequestHeaders headers, string accessToken, string correlationId)
    {
        headers.Add("Authorization", $"Bearer {accessToken}");
        headers.Add("X-SF-Service-Token", settings.Token());
        headers.Add("X-Request-ID", correlationId);
    }

    private async Task<HttpResponseMessage?> SendAsync(RequestInformation request, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(settings.Timeout);
        try
        {
            return await Adapters.SendRawAsync(_adapter, request, timeout.Token).ConfigureAwait(false);
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException or IOException)
        {
            return null;
        }
    }
}

/// <summary>
/// The schema engine's generate-sql through its generated Kiota client (III.4). The stored document
/// bytes are the request body unchanged; the engine authenticates the orchestrator with
/// <c>Authorization: Bearer</c> and the orchestrator's own token (ADR-0014). The engine holds no
/// user data, so the user's token is not sent to it.
/// </summary>
public sealed class EngineGateway(HttpClient http, UpstreamSettings settings) : IEngine, ISqlGate
{
    private readonly SchemaEngineApiClient _client = new(Adapters.Create(http, settings.BaseUrl));
    private readonly HttpClientRequestAdapter _adapter = Adapters.Create(http, settings.BaseUrl);

    public async Task<Generation> GenerateSqlAsync(byte[] document, string correlationId, CancellationToken cancellationToken)
    {
        var request = _client.Api.V1.GenerateSql.ToPostRequestInformation(new SchemaForge.Contracts.SchemaEngineClient.Api.V1.GenerateSql.GenerateSqlPostRequestBody(), config =>
        {
            config.Headers.Add("Authorization", $"Bearer {settings.Token()}");
            config.Headers.Add("X-Request-ID", correlationId);
        });
        request.SetStreamContent(new MemoryStream(document), "application/json");

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(settings.Timeout);
        HttpResponseMessage response;
        try
        {
            response = await Adapters.SendRawAsync(_adapter, request, timeout.Token).ConfigureAwait(false);
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException or IOException)
        {
            return Generation.Failed(GenerationOutcome.Unavailable);
        }

        using (response)
        {
            if (response.StatusCode == HttpStatusCode.OK)
            {
                var body = await response.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false);
                var script = await KiotaJsonSerializer.DeserializeAsync(new MemoryStream(body), GenerationScript.CreateFromDiscriminatorValue, cancellationToken).ConfigureAwait(false);
                using var raw = JsonDocument.Parse(body);
                var warnings = raw.RootElement.TryGetProperty("warnings", out var w) ? w.GetRawText() : "[]";
                return script?.Sql is { } sql ? new Generation(GenerationOutcome.Script, sql, warnings, null) : Generation.Failed(GenerationOutcome.Unavailable);
            }

            if (response.StatusCode == HttpStatusCode.UnprocessableEntity)
            {
                using var raw = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false));
                var code = raw.RootElement.TryGetProperty("code", out var c) ? c.GetString() : null;
                return code == "MODEL_INVALID"
                    ? Generation.Failed(GenerationOutcome.ModelInvalid, raw.RootElement.TryGetProperty("issues", out var issues) ? issues.GetRawText() : "[]")
                    : Generation.Failed(GenerationOutcome.DocumentRefused);
            }

            return Generation.Failed(GenerationOutcome.Unavailable);
        }
    }

    /// <summary>
    /// Feature 018: the worksheet's query gate, <c>POST /api/v1/sql/analyze</c>. Only the query
    /// and the session's table names are sent; the engine never runs the query.
    /// </summary>
    public async Task<SqlAnalysisResult> AnalyzeAsync(string sql, IReadOnlyList<string> tables, string correlationId, CancellationToken cancellationToken)
    {
        var body = new SqlAnalysisRequest { Sql = sql, Tables = [.. tables] };
        var request = _client.Api.V1.Sql.Analyze.ToPostRequestInformation(body, config =>
        {
            config.Headers.Add("Authorization", $"Bearer {settings.Token()}");
            config.Headers.Add("X-Request-ID", correlationId);
        });

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(settings.Timeout);
        HttpResponseMessage response;
        try
        {
            response = await Adapters.SendRawAsync(_adapter, request, timeout.Token).ConfigureAwait(false);
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException or IOException)
        {
            return SqlAnalysisResult.Of(SqlAnalysisOutcome.Unavailable);
        }

        using (response)
        {
            if (response.StatusCode == HttpStatusCode.RequestEntityTooLarge)
            {
                return SqlAnalysisResult.Of(SqlAnalysisOutcome.TooLarge);
            }

            if (response.StatusCode != HttpStatusCode.OK)
            {
                return SqlAnalysisResult.Of(SqlAnalysisOutcome.Unavailable);
            }

            try
            {
                return ParseAnalysis(await response.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false));
            }
            catch (Exception exception) when (exception is JsonException or InvalidOperationException or FormatException or KeyNotFoundException)
            {
                return SqlAnalysisResult.Of(SqlAnalysisOutcome.Unavailable);
            }
        }
    }

    /// <summary>Reads the engine's SqlAnalysis answer; public for tests.</summary>
    public static SqlAnalysisResult ParseAnalysis(byte[] body)
    {
        using var raw = JsonDocument.Parse(body);
        var root = raw.RootElement;
        if (root.GetProperty("allowed").GetBoolean())
        {
            return SqlAnalysisResult.Of(SqlAnalysisOutcome.Allowed);
        }

        var issues = new List<SqlIssueInfo>();
        foreach (var issue in root.GetProperty("issues").EnumerateArray())
        {
            WorksheetPositionInfo? position = null;
            if (issue.TryGetProperty("position", out var p) && p.ValueKind == JsonValueKind.Object)
            {
                position = new WorksheetPositionInfo(p.GetProperty("offset").GetInt32(), p.GetProperty("line").GetInt32(), p.GetProperty("column").GetInt32());
            }

            issues.Add(new SqlIssueInfo(issue.GetProperty("reason").GetString()!, issue.GetProperty("message").GetString()!, position));
        }

        return new SqlAnalysisResult(SqlAnalysisOutcome.Refused, issues);
    }
}
