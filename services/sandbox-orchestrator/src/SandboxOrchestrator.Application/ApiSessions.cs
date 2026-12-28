using System.Security.Cryptography;
using System.Text;

namespace SandboxOrchestrator.Application;

public enum BrokerOutcome
{
    Answered,

    /// <summary>The start queue is full (reject-publish).</summary>
    Busy,

    /// <summary>The broker can't be reached.</summary>
    Unavailable,

    /// <summary>No answer in time.</summary>
    Timeout,

    /// <summary>No worker queue for the session: its worker is gone.</summary>
    Gone,
}

/// <summary>
/// What is left of feature 013's API sessions after the Try API removal (ADR-0019): the script
/// hash that worksheet sessions (feature 018) send to the worker.
/// </summary>
public static class ApiSessions
{
    /// <summary>The script's SHA-256, as the worker checks it.</summary>
    public static string Sha256(string script) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(script)));
}
