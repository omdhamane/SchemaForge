using System.Collections.Frozen;
using System.Security.Cryptography;
using System.Text;

namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// The per-start service credentials (research R9; the pattern of ADR-0007, made per caller by
/// ADR-0014). At start the orchestrator writes one token per allowed caller: 32 random bytes,
/// base64url, at <c>&lt;dir&gt;/&lt;caller&gt;/token</c>, where <c>&lt;dir&gt;</c> is the directory of
/// <c>SF_SERVICE_TOKEN_FILE</c> (temporary file, then rename; mode 0400). Each caller mounts only
/// its own subdirectory and sends the value as <c>X-SF-Service-Token</c>. Every request except
/// <c>/health/*</c> must carry one; the check is constant-time and runs before any other
/// handling. The values are never logged; the caller's name is.
/// </summary>
public sealed class ServiceCredential
{
    public const string HeaderName = "X-SF-Service-Token";

    /// <summary>The <see cref="HttpContext.Items"/> key holding the authenticated caller's name.</summary>
    public const string CallerKey = "sf.caller";

    private readonly FrozenDictionary<string, byte[]> _expected;

    private ServiceCredential(Dictionary<string, string> tokens) =>
        _expected = tokens.ToFrozenDictionary(pair => pair.Key, pair => Encoding.ASCII.GetBytes(pair.Value), StringComparer.Ordinal);

    /// <summary>The callers this start accepts, in order.</summary>
    public IReadOnlyList<string> Callers => [.. _expected.Keys.Order(StringComparer.Ordinal)];

    /// <summary>Creates this start's credentials and writes each to &lt;dir of <paramref name="tokenFile"/>&gt;/&lt;caller&gt;/token.</summary>
    public static ServiceCredential CreateAndWrite(string tokenFile, IReadOnlyList<string> callers)
    {
        ArgumentNullException.ThrowIfNull(tokenFile);
        ArgumentNullException.ThrowIfNull(callers);
        if (callers.Count == 0)
        {
            throw new ArgumentException("At least one caller is required.", nameof(callers));
        }

        var directory = Path.GetDirectoryName(Path.GetFullPath(tokenFile))!;
        var name = Path.GetFileName(tokenFile);
        var tokens = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var caller in callers)
        {
            if (!IsCallerName(caller) || tokens.ContainsKey(caller))
            {
                throw new ArgumentException($"Invalid or repeated caller name '{caller}'.", nameof(callers));
            }

            var token = Base64Url(RandomNumberGenerator.GetBytes(32));
            AtomicFile.Write(Path.Combine(directory, caller, name), token, UnixFileMode.UserRead);
            tokens[caller] = token;
        }

        return new ServiceCredential(tokens);
    }

    /// <summary>Parses <c>SF_SERVICE_CALLERS</c> ("gateway,orchestrator").</summary>
    public static IReadOnlyList<string> ParseCallers(string? value, string fallback) =>
        [.. (string.IsNullOrWhiteSpace(value) ? fallback : value)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)];

    /// <summary>The caller whose token <paramref name="presented"/> is, or null. Every token is compared.</summary>
    public string? Match(string? presented)
    {
        if (presented is null)
        {
            return null;
        }

        var bytes = Encoding.ASCII.GetBytes(presented);
        string? match = null;
        foreach (var (caller, expected) in _expected)
        {
            // No early exit: the time taken doesn't depend on which caller (if any) matched.
            if (CryptographicOperations.FixedTimeEquals(bytes, expected))
            {
                match = caller;
            }
        }

        return match;
    }

    internal static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static bool IsCallerName(string caller) =>
        caller.Length is > 0 and <= 32 && caller.All(c => c is (>= 'a' and <= 'z') or '-');
}

/// <summary>Which operations a caller may use (ADR-0014 §4). Without a policy, every caller may use everything.</summary>
public interface ICallerPolicy
{
    bool Allows(string caller, HttpRequest request);
}

/// <summary>
/// Middleware: 401 SERVICE_UNAUTHORIZED unless the request carries one of this start's credentials;
/// 403 CALLER_NOT_ALLOWED when the caller's policy doesn't allow the operation.
/// </summary>
public sealed class ServiceCredentialMiddleware(RequestDelegate next, ServiceCredential credential)
{
    public Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (context.Request.Path.StartsWithSegments("/health", StringComparison.Ordinal))
        {
            return next(context);
        }

        var presented = context.Request.Headers[ServiceCredential.HeaderName];
        var caller = presented.Count == 1 ? credential.Match(presented[0]) : null;
        if (caller is null)
        {
            return ErrorEnvelope.WriteAsync(context, StatusCodes.Status401Unauthorized, "SERVICE_UNAUTHORIZED");
        }

        context.Items[ServiceCredential.CallerKey] = caller;
        var policy = context.RequestServices.GetService<ICallerPolicy>();
        return policy is null || policy.Allows(caller, context.Request)
            ? next(context)
            : ErrorEnvelope.WriteAsync(context, StatusCodes.Status403Forbidden, "CALLER_NOT_ALLOWED");
    }
}

/// <summary>Writes a file atomically: a temporary file in the same directory, then a rename.</summary>
public static class AtomicFile
{
    public static void Write(string path, string content, UnixFileMode mode)
    {
        ArgumentNullException.ThrowIfNull(path);
        var directory = Path.GetDirectoryName(Path.GetFullPath(path))!;
        Directory.CreateDirectory(directory);
        var temp = Path.Combine(directory, $".{Path.GetFileName(path)}-{Guid.NewGuid():N}");
        File.WriteAllText(temp, content);
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(temp, mode);
        }

        // On Windows a read-only target or a file scanner can block the replace for a moment.
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                File.Move(temp, path, overwrite: true);
                return;
            }
            catch (UnauthorizedAccessException) when (OperatingSystem.IsWindows() && attempt < 20)
            {
                Thread.Sleep(50);
            }
            catch (IOException) when (OperatingSystem.IsWindows() && attempt < 20)
            {
                Thread.Sleep(50);
            }
        }
    }
}
