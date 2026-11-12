using System.Net;
using System.Net.Sockets;
using IdentityService.Api.Hosting;

namespace IdentityService.IntegrationTests;

/// <summary>T018: <c>--probe ready|live</c> is the Compose health check (research R15).</summary>
public sealed class ModesTests
{
    private static int FreePort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    [Fact]
    public async Task Probe_SucceedsAgainstARunningServiceAndFailsAgainstAStoppedOne()
    {
        var port = FreePort();
        var dir = Directory.CreateTempSubdirectory("sf-probe-").FullName;
        var app = ServiceHost.Build([
            $"--PORT={port}",
            $"--SF_SERVICE_TOKEN_FILE={Path.Combine(dir, "token")}",
            $"--SF_JWKS_FILE={Path.Combine(dir, "jwks.json")}",
            "--SF_DB_HOST=127.0.0.1",
            "--SF_DB_PORT=1",
        ]);
        await app.StartAsync();
        try
        {
            Assert.Equal(0, await Modes.ProbeAsync("live", port));
            // The database is unreachable, so the service is live but not ready.
            Assert.Equal(1, await Modes.ProbeAsync("ready", port));
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }

        Assert.Equal(1, await Modes.ProbeAsync("live", port));
        Directory.Delete(dir, recursive: true);
    }

    [Fact]
    public async Task Probe_RefusesAnUnknownTarget() => Assert.Equal(2, await Modes.ProbeAsync("other", 1));
}
