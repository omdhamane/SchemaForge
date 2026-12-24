using System.Globalization;
using System.Text;
using System.Text.Json;
using ProjectService.Api.Hosting;
using ProjectService.Application;
using ProjectService.Domain;

namespace ProjectService.Api.Endpoints;

/// <summary>
/// The projects API (packages/contracts/openapi/projects.v1.yaml; contracts/api.md §4). The owner
/// is always the verified token's subject (<see cref="UserAuthenticationMiddleware"/>); a project
/// of another user is answered exactly like an unknown one.
/// </summary>
public static class ProjectEndpoints
{
    public static void Map(IEndpointRouteBuilder endpoints)
    {
        var projects = endpoints.MapGroup("/api/v1/projects");
        projects.MapGet(string.Empty, ListAsync);
        projects.MapPost(string.Empty, CreateAsync);
        // Feature 015: Manage schemas. A literal segment wins over {projectId}.
        projects.MapGet("/overview", OverviewAsync);
        projects.MapGet("/{projectId}", GetAsync);
        projects.MapDelete("/{projectId}", DeleteAsync);
        projects.MapPatch("/{projectId}", UpdateAsync);
        projects.MapPost("/{projectId}/duplicate", DuplicateAsync);
        projects.MapGet("/{projectId}/revisions", ListRevisionsAsync);
        projects.MapPost("/{projectId}/revisions", SaveAsync);
        projects.MapGet("/{projectId}/revisions/{number:int}/document", DocumentAsync);
        projects.MapPost("/{projectId}/revisions/{number:int}/restore", RestoreAsync);
    }

    private static async Task<IResult> ListAsync(HttpContext context, ProjectsService service)
    {
        var archivedText = context.Request.Query["archived"].ToString();
        if (archivedText is not ("" or "true" or "false"))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "VALIDATION_FAILED", "/archived");
        }

        var list = await service.ListAsync(Owner(context), archivedText == "true", context.RequestAborted).ConfigureAwait(false);
        return Results.Json(new { projects = list.Select(Project) });
    }

    private static async Task<IResult> OverviewAsync(HttpContext context, ProjectsService service)
    {
        var list = await service.OverviewAsync(Owner(context), context.RequestAborted).ConfigureAwait(false);
        return Results.Json(new
        {
            projects = list.Select(o => new
            {
                id = o.Project.Id,
                name = o.Project.Name,
                archived = o.Project.Archived,
                createdAt = o.Project.CreatedAt,
                updatedAt = o.Project.UpdatedAt,
                latestRevision = o.Project.LatestRevision,
                revisions = o.Revisions,
                storageBytes = o.StorageBytes,
                tables = o.Tables,
                rows = o.Rows,
            }),
        });
    }

    /// <summary>Feature 015: permanent delete; 204, or 404 exactly as for an unknown project.</summary>
    private static async Task<IResult> DeleteAsync(HttpContext context, string projectId, ProjectsService service)
    {
        var result = await service.DeleteAsync(Owner(context), projectId, context.RequestAborted).ConfigureAwait(false);
        return result.Ok ? Results.NoContent() : Error(context, result, projectId);
    }

    private static async Task<IResult> CreateAsync(HttpContext context, ProjectsService service)
    {
        if (!IsJson(context))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status415UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
        }

        var body = await ReadBodyAsync(context).ConfigureAwait(false);
        var result = await service.CreateAsync(Owner(context), context.Request.Query["name"], context.Request.Query["kind"], body, context.RequestAborted).ConfigureAwait(false);
        return result.Ok ? Results.Json(Project(result.Value!), statusCode: StatusCodes.Status201Created) : Error(context, result);
    }

    private static async Task<IResult> GetAsync(HttpContext context, string projectId, ProjectsService service)
    {
        var result = await service.GetAsync(Owner(context), projectId, context.RequestAborted).ConfigureAwait(false);
        return result.Ok ? Results.Json(Project(result.Value!)) : Error(context, result, projectId);
    }

    private static async Task<IResult> UpdateAsync(HttpContext context, string projectId, ProjectsService service)
    {
        if (!IsJson(context))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status415UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
        }

        // Body: { name?, archived? } with at least one and no other property (projects.v1.yaml).
        string? name = null;
        var nameGiven = false;
        bool? archived = null;
        try
        {
            using var document = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: context.RequestAborted).ConfigureAwait(false);
            if (document.RootElement.ValueKind != JsonValueKind.Object || !document.RootElement.EnumerateObject().Any())
            {
                return Invalid(context, "/");
            }

            foreach (var property in document.RootElement.EnumerateObject())
            {
                switch (property.Name)
                {
                    case "name" when property.Value.ValueKind == JsonValueKind.String:
                        name = property.Value.GetString();
                        nameGiven = true;
                        break;
                    case "archived" when property.Value.ValueKind is JsonValueKind.True or JsonValueKind.False:
                        archived = property.Value.GetBoolean();
                        break;
                    default:
                        return Invalid(context, "/" + property.Name);
                }
            }
        }
        catch (JsonException)
        {
            return Invalid(context, "/");
        }

        var result = await service.UpdateAsync(Owner(context), projectId, name, nameGiven, archived, context.RequestAborted).ConfigureAwait(false);
        return result.Ok ? Results.Json(Project(result.Value!)) : Error(context, result, projectId);
    }

    private static async Task<IResult> DuplicateAsync(HttpContext context, string projectId, ProjectsService service)
    {
        var result = await service.DuplicateAsync(Owner(context), projectId, context.RequestAborted).ConfigureAwait(false);
        return result.Ok ? Results.Json(Project(result.Value!), statusCode: StatusCodes.Status201Created) : Error(context, result, projectId);
    }

    private static async Task<IResult> ListRevisionsAsync(HttpContext context, string projectId, ProjectsService service)
    {
        int? before = null;
        var beforeText = context.Request.Query["before"].ToString();
        if (beforeText.Length > 0)
        {
            if (!int.TryParse(beforeText, NumberStyles.None, CultureInfo.InvariantCulture, out var value) || value < 2)
            {
                return Invalid(context, "/before");
            }

            before = value;
        }

        var result = await service.ListRevisionsAsync(Owner(context), projectId, before, context.RequestAborted).ConfigureAwait(false);
        if (!result.Ok)
        {
            return Error(context, result, projectId);
        }

        var page = result.Value!;
        var body = new Dictionary<string, object>(StringComparer.Ordinal) { ["revisions"] = page.Revisions.Select(Revision).ToList() };
        if (page.NextBefore is { } next)
        {
            body["nextBefore"] = next;
        }

        return Results.Json(body);
    }

    private static async Task<IResult> SaveAsync(HttpContext context, string projectId, ProjectsService service)
    {
        var owner = Owner(context);
        // Ownership first (404), before anything about the request body is judged.
        var access = await service.GetAsync(owner, projectId, context.RequestAborted).ConfigureAwait(false);
        if (!access.Ok)
        {
            return Error(context, access, projectId);
        }

        if (!IsJson(context))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status415UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
        }

        if (!int.TryParse(context.Request.Query["baseRevision"], NumberStyles.None, CultureInfo.InvariantCulture, out var baseRevision))
        {
            return Invalid(context, "/baseRevision");
        }

        var body = await ReadBodyAsync(context).ConfigureAwait(false);
        var result = await service.SaveAsync(owner, projectId, baseRevision, context.Request.Query["kind"], body, context.RequestAborted).ConfigureAwait(false);
        return result.Ok ? SaveResponse(result.Value!) : Error(context, result, projectId);
    }

    private static async Task<IResult> DocumentAsync(HttpContext context, string projectId, int number, ProjectsService service)
    {
        var result = await service.GetDocumentAsync(Owner(context), projectId, number, context.RequestAborted).ConfigureAwait(false);
        return result.Ok
            ? Results.Text(result.Value!, "application/json", Encoding.UTF8)
            : Error(context, result, projectId);
    }

    private static async Task<IResult> RestoreAsync(HttpContext context, string projectId, int number, ProjectsService service)
    {
        var owner = Owner(context);
        var access = await service.GetAsync(owner, projectId, context.RequestAborted).ConfigureAwait(false);
        if (!access.Ok)
        {
            return Error(context, access, projectId);
        }

        if (!IsJson(context))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status415UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
        }

        int baseRevision;
        try
        {
            using var document = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: context.RequestAborted).ConfigureAwait(false);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || root.EnumerateObject().Count() != 1
                || !root.TryGetProperty("baseRevision", out var value)
                || value.ValueKind != JsonValueKind.Number
                || !value.TryGetInt32(out baseRevision)
                || baseRevision < 1)
            {
                return Invalid(context, "/baseRevision");
            }
        }
        catch (JsonException)
        {
            return Invalid(context, "/");
        }

        var result = await service.RestoreAsync(owner, projectId, number, baseRevision, context.RequestAborted).ConfigureAwait(false);
        return result.Ok ? SaveResponse(result.Value!) : Error(context, result, projectId);
    }

    private static OwnerId Owner(HttpContext context) => UserAuthenticationMiddleware.Owner(context);

    private static bool IsJson(HttpContext context) =>
        context.Request.ContentType?.Split(';')[0].Trim().Equals("application/json", StringComparison.OrdinalIgnoreCase) == true;

    private static async Task<ReadOnlyMemory<byte>> ReadBodyAsync(HttpContext context)
    {
        using var buffer = new MemoryStream();
        await context.Request.Body.CopyToAsync(buffer, context.RequestAborted).ConfigureAwait(false);
        return buffer.ToArray();
    }

    private static object Project(ProjectSummary project) => new
    {
        id = project.Id,
        name = project.Name,
        archived = project.Archived,
        createdAt = project.CreatedAt,
        updatedAt = project.UpdatedAt,
        latestRevision = project.LatestRevision,
    };

    private static Dictionary<string, object> Revision(RevisionSummary revision)
    {
        var body = new Dictionary<string, object>(StringComparer.Ordinal)
        {
            ["number"] = revision.Number,
            ["kind"] = RevisionKinds.Name(revision.Kind),
            ["createdAt"] = revision.CreatedAt,
            ["sizeBytes"] = revision.SizeBytes,
        };
        if (revision.RestoredFrom is { } from)
        {
            body["restoredFrom"] = from;
        }

        return body;
    }

    private static IResult SaveResponse(SaveResult result)
    {
        var body = new Dictionary<string, object>(StringComparer.Ordinal)
        {
            ["unchanged"] = result.Unchanged,
            ["project"] = Project(result.Project),
        };
        if (result.Revision is { } revision)
        {
            body["revision"] = Revision(revision);
        }

        return Results.Json(body, statusCode: result.Unchanged ? StatusCodes.Status200OK : StatusCodes.Status201Created);
    }

    private static IResult Invalid(HttpContext context, string path) =>
        ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "VALIDATION_FAILED", path);

    private static IResult Error<T>(HttpContext context, ProjectResult<T> result, string? projectId = null)
    {
        if (result.Refused && projectId is not null)
        {
            var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("ProjectService.Security");
            SecurityLog.ProjectAccessRefused(logger, Owner(context).Value, projectId);
        }

        return result.Error switch
        {
            ProjectError.NotFound => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "PROJECT_NOT_FOUND"),
            ProjectError.RevisionNotFound => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "REVISION_NOT_FOUND"),
            ProjectError.NameInvalid => ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "NAME_INVALID", "/name"),
            ProjectError.DocumentTooLarge => ErrorEnvelope.Result(context, StatusCodes.Status413PayloadTooLarge, "DOCUMENT_TOO_LARGE"),
            ProjectError.DocumentRefused => Refused(context, result.Reason!, result.Path),
            ProjectError.Conflict => Conflict(context, result.LatestRevision!.Value),
            ProjectError.Archived => ErrorEnvelope.Result(context, StatusCodes.Status409Conflict, "PROJECT_ARCHIVED"),
            _ => ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "VALIDATION_FAILED", result.Path),
        };
    }

    private static IResult Refused(HttpContext context, string reason, string? path)
    {
        var body = ErrorEnvelope.Body(context, "DOCUMENT_REFUSED", path, DocumentMessages.For(reason));
        body["reason"] = reason;
        return Results.Json(body, statusCode: StatusCodes.Status422UnprocessableEntity);
    }

    private static IResult Conflict(HttpContext context, int latestRevision)
    {
        var body = ErrorEnvelope.Body(context, "REVISION_CONFLICT");
        body["latestRevision"] = latestRevision;
        return Results.Json(body, statusCode: StatusCodes.Status409Conflict);
    }
}

/// <summary>The editor's wording for each refusal stage (003 document-parsing.md).</summary>
public static class DocumentMessages
{
    public static string For(string reason) => reason switch
    {
        "INVALID_UTF8" => "The file is not valid UTF-8 text.",
        "INVALID_JSON" => "The file is not valid JSON.",
        "INVALID_UNICODE" => "The file contains invalid Unicode text.",
        "NOT_A_MODEL" => "This file is not a SchemaForge model.",
        "UNSUPPORTED_FORMAT_VERSION" => "Unsupported format version. This editor opens version 1 files.",
        _ => "This file is not a valid SchemaForge model.",
    };
}
