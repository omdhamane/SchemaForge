using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// Where the HTTP listener accepts connections (FR-041, ADR-0012 T3b). The orchestrator shares the
/// sandbox-queue network with the worker; its API must not be reachable from there. So it listens on
/// 127.0.0.1 (the health probe) and on each local address outside the excluded subnets
/// (<c>SF_SANDBOX_QUEUE_SUBNET</c>, <c>SF_SANDBOX_STATE_SUBNET</c>, fixed in compose.yaml). Without
/// excluded subnets (tests, development) it listens on every address.
/// </summary>
public static class ListenerAddresses
{
    public static IReadOnlyList<IPNetwork> ParseSubnets(params string?[] values)
    {
        var subnets = new List<IPNetwork>();
        foreach (var value in values)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                continue;
            }

            subnets.Add(IPNetwork.TryParse(value.Trim(), out var network)
                ? network
                : throw new InvalidOperationException($"'{value}' is not a subnet in CIDR notation."));
        }

        return subnets;
    }

    /// <summary>
    /// The addresses to listen on, from the machine's addresses: loopback, plus every IPv4 address
    /// not in an excluded subnet. Null means "every address" (no subnets excluded).
    /// </summary>
    public static IReadOnlyList<IPAddress>? Select(IEnumerable<IPAddress> local, IReadOnlyList<IPNetwork> excluded)
    {
        ArgumentNullException.ThrowIfNull(local);
        ArgumentNullException.ThrowIfNull(excluded);
        if (excluded.Count == 0)
        {
            return null;
        }

        var addresses = local
            .Where(address => address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(address))
            .Where(address => !excluded.Any(subnet => subnet.Contains(address)))
            .Distinct()
            .OrderBy(address => address.ToString(), StringComparer.Ordinal)
            .ToList();
        if (addresses.Count == 0)
        {
            throw new InvalidOperationException("No local address outside the sandbox subnets: the orchestrator would not be reachable from the gateway.");
        }

        return [IPAddress.Loopback, .. addresses];
    }

    public static IEnumerable<IPAddress> Local() =>
        NetworkInterface.GetAllNetworkInterfaces()
            .Where(nic => nic.OperationalStatus == OperationalStatus.Up)
            .SelectMany(nic => nic.GetIPProperties().UnicastAddresses)
            .Select(unicast => unicast.Address);
}
