using System.Security.Cryptography;
using System.Text;

namespace IdentityService.Api.Hosting;

/// <summary>
/// The per-start service credential (research R9; the pattern of ADR-0007). At start the service
/// writes 32 random bytes, base64url, to <c>SF_SERVICE_TOKEN_FILE</c> (temporary file, then rename;
/// mode 0400). The gateway mounts the volume read-only and sends the value as
/// <c>X-SF-Service-Token</c>. Every request except <c>/health/*</c> must carry it; the check is
/// constant-time and runs before any other handling. The value is never logged.
/// </summary>
public sealed class ServiceCredential
{
    public const string HeaderName = "X-SF-Service-Token";

    private readonly byte[] _expected;

    private ServiceCredential(string token) => _expected = Encoding.ASCII.GetBytes(token);

    /// <summary>Creates this start's credential and writes it to <paramref name="path"/>.</summary>
    public static ServiceCredential CreateAndWrite(string path)
    {
        ArgumentNullException.ThrowIfNull(path);
        var token = Base64Url(RandomNumberGenerator.GetBytes(32));
        AtomicFile.Write(path, token, UnixFileMode.UserRead);
        return new ServiceCredential(token);
    }

    public bool Matches(string? presented)
    {
        if (presented is null)
        {
            return false;
        }

        var bytes = Encoding.ASCII.GetBytes(presented);
        return CryptographicOperations.FixedTimeEquals(bytes, _expected);
    }

    internal static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

/// <summary>Middleware: 401 SERVICE_UNAUTHORIZED unless the request carries this start's credential.</summary>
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
        return presented.Count == 1 && credential.Matches(presented[0])
            ? next(context)
            : ErrorEnvelope.WriteAsync(context, StatusCodes.Status401Unauthorized, "SERVICE_UNAUTHORIZED");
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
