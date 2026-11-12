using System.Globalization;

namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// Command-line modes besides serving (feature 005 T025; as project-service). <c>--probe ready|live</c> is the Compose health
/// check: the chiseled runtime image has no shell, wget or curl (research R15).
/// </summary>
public static class Modes
{
    /// <summary>GET 127.0.0.1:PORT/health/{which}; 0 on 200, otherwise 1. Timeout 2 s.</summary>
    public static async Task<int> ProbeAsync(string which, int port)
    {
        if (which is not ("ready" or "live"))
        {
            await Console.Error.WriteLineAsync("usage: --probe ready|live").ConfigureAwait(false);
            return 2;
        }

        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
        try
        {
            var uri = new Uri(string.Create(CultureInfo.InvariantCulture, $"http://127.0.0.1:{port}/health/{which}"));
            using var response = await client.GetAsync(uri).ConfigureAwait(false);
            return response.IsSuccessStatusCode ? 0 : 1;
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException)
        {
            return 1;
        }
    }

    /// <summary>The port the service listens on (PORT, default 8080).</summary>
    public static int Port() =>
        int.TryParse(Environment.GetEnvironmentVariable("PORT"), NumberStyles.None, CultureInfo.InvariantCulture, out var port) && port > 0
            ? port
            : 8080;
}
