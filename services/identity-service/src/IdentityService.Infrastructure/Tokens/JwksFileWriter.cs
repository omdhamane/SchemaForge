using System.Text.Json;

namespace IdentityService.Infrastructure.Tokens;

/// <summary>
/// Publishes this start's public signing key as a JWKS document (research R4): written to a
/// temporary file in the same directory, then renamed over the old one, mode 0444. The gateway and
/// project-service mount the volume read-only. Only public parameters are written.
/// </summary>
public static class JwksFileWriter
{
    public static void Write(string path, Es256TokenIssuer issuer)
    {
        ArgumentNullException.ThrowIfNull(path);
        ArgumentNullException.ThrowIfNull(issuer);
        var json = JsonSerializer.Serialize(new { keys = new[] { issuer.PublicJwk() } });
        var directory = Path.GetDirectoryName(Path.GetFullPath(path))!;
        Directory.CreateDirectory(directory);
        var temp = Path.Combine(directory, $".jwks-{Guid.NewGuid():N}");
        File.WriteAllText(temp, json);
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(temp, UnixFileMode.UserRead | UnixFileMode.GroupRead | UnixFileMode.OtherRead);
        }
        else if (File.Exists(path))
        {
            File.SetAttributes(path, FileAttributes.Normal);
        }

        File.Move(temp, path, overwrite: true);
    }
}
