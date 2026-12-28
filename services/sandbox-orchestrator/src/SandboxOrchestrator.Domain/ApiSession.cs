namespace SandboxOrchestrator.Domain;

public enum ApiEndReason
{
    /// <summary>The user ended it, or closed the playground.</summary>
    Closed,

    /// <summary>Its 15 minutes passed.</summary>
    Expired,

    /// <summary>Its worker no longer holds it (the worker restarted).</summary>
    Lost,
}

public static class ApiEndReasons
{
    public static string Name(ApiEndReason reason) => reason switch
    {
        ApiEndReason.Closed => "closed",
        ApiEndReason.Expired => "expired",
        _ => "lost",
    };

    public static ApiEndReason? Parse(string? name) => name switch
    {
        "closed" => ApiEndReason.Closed,
        "expired" => ApiEndReason.Expired,
        "lost" => ApiEndReason.Lost,
        _ => null,
    };
}

/// <summary>
/// The session lifetime cap that worksheet sessions (feature 018) share; the rest of the API-session
/// limits went with the Try API removal (ADR-0019).
/// </summary>
public static class ApiSessionLimits
{
    /// <summary>The longest lifetime ADR-0012 allows.</summary>
    public static readonly TimeSpan MaxLifetime = TimeSpan.FromMinutes(15);
}
