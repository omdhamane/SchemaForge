using IdentityService.Api.Hosting;

// identity-service (feature 004). Modes:
//   (none)                serve HTTP on PORT
//   --probe ready|live    Compose health check; exit 0 when the endpoint answers 200
//   --migrate             apply EF Core migrations with the owner role, then exit (identity-migrate)
if (args.Length >= 2 && args[0] == "--probe")
{
    return await Modes.ProbeAsync(args[1], Modes.Port()).ConfigureAwait(false);
}

if (args.Contains("--migrate"))
{
    return await Migrations.RunAsync(args).ConfigureAwait(false);
}

var app = ServiceHost.Build(args);
await app.RunAsync().ConfigureAwait(false);
return 0;

/// <summary>Entry point; public so integration tests can host the service.</summary>
public partial class Program;
