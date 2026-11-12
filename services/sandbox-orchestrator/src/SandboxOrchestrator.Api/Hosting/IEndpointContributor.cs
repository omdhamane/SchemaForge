namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// Adds endpoints to the app after the built-in ones. Production registers none; frame tests use
/// it for throwing and echoing endpoints.
/// </summary>
public interface IEndpointContributor
{
    void Map(IEndpointRouteBuilder endpoints);
}
