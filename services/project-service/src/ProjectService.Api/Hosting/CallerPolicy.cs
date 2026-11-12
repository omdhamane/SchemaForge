using System.Text.RegularExpressions;

namespace ProjectService.Api.Hosting;

/// <summary>
/// project-service's callers (feature 005, ADR-0014 §4): the gateway may use every operation; the
/// sandbox orchestrator may only read a project and a revision's document, so a compromised
/// orchestrator can't change any project.
/// </summary>
public sealed partial class CallerPolicy : ICallerPolicy
{
    [GeneratedRegex("^/api/v1/projects/[^/]+$")]
    private static partial Regex Project();

    [GeneratedRegex("^/api/v1/projects/[^/]+/revisions/[0-9]+/document$")]
    private static partial Regex Document();

    public bool Allows(string caller, HttpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        return caller switch
        {
            "gateway" => true,
            "orchestrator" => HttpMethods.IsGet(request.Method)
                && (Project().IsMatch(request.Path.Value ?? string.Empty) || Document().IsMatch(request.Path.Value ?? string.Empty)),
            _ => false,
        };
    }
}
