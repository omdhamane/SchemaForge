using SandboxWorker.Host;
using SandboxWorker.Host.Hosting;

// sandbox-worker (feature 005). Modes:
//   (none)                       consume jobs, execute them in sandbox-db, sweep leftovers
//   --probe ready|live           Compose health check; exit 0 when the endpoint answers 200
//   --probe connect <host:port>  containment check N4: exit 0 if a TCP connection opens (T061)
//   --probe broker               broker identity checks: a worker can't queue jobs or forge user-id
//   --probe leftovers            teardown check T1: run databases and roles left, and /tmp entries
//   --containment-probe          run the fixed containment probes and print a JSON report (T061)
if (args.Length >= 3 && args[0] == "--probe" && args[1] == "connect")
{
    return await ContainmentProbe.ConnectAsync(args[2]).ConfigureAwait(false);
}

if (args.Length >= 2 && args[0] == "--probe" && args[1] == "broker")
{
    return await ContainmentProbe.BrokerAsync().ConfigureAwait(false);
}

if (args.Length >= 2 && args[0] == "--probe" && args[1] == "leftovers")
{
    return await ContainmentProbe.LeftoversAsync().ConfigureAwait(false);
}

if (args.Length >= 2 && args[0] == "--probe")
{
    return await Modes.ProbeAsync(args[1], Modes.Port()).ConfigureAwait(false);
}

if (args.Contains("--containment-probe"))
{
    return await ContainmentProbe.RunAsync(args).ConfigureAwait(false);
}

var app = WorkerHost.Build(args);
await app.RunAsync().ConfigureAwait(false);
return 0;

/// <summary>Entry point; public so integration tests can host the worker.</summary>
public partial class Program;
