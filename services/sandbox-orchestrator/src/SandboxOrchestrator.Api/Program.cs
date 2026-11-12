using SandboxOrchestrator.Api.Hosting;

// sandbox-orchestrator (feature 005). Modes:
//   (none)                serve HTTP on PORT (needs SF_SANDBOX_MODE=local, ADR-0012)
//   --probe ready|live    Compose health check; exit 0 when the endpoint answers 200
//   --render-secrets      the sandbox-secrets job: per-start broker and Redis credentials (T022)
if (args.Length >= 2 && args[0] == "--probe")
{
    return await Modes.ProbeAsync(args[1], Modes.Port()).ConfigureAwait(false);
}

if (args.Contains("--render-secrets"))
{
    var configuration = new ConfigurationBuilder().AddEnvironmentVariables().AddCommandLine(args).Build();
    return RenderSecrets.Run(RenderSecrets.Paths.From(configuration));
}

var app = ServiceHost.Build(args);
await app.RunAsync().ConfigureAwait(false);
return 0;

/// <summary>Entry point; public so integration tests can host the service.</summary>
public partial class Program;
