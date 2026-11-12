using Npgsql;

namespace IdentityService.Infrastructure.Persistence;

/// <summary>
/// Connection settings for the identity database (research R2, R3). The password is read from a
/// file the database container generates on its first start; it is never logged.
/// </summary>
public sealed record DatabaseSettings(string Host, int Port, string Name, string User, string PasswordFile)
{
    /// <summary>The connection string, with the password read from <see cref="PasswordFile"/> now.</summary>
    public string ConnectionString()
    {
        var builder = new NpgsqlConnectionStringBuilder
        {
            Host = Host,
            Port = Port,
            Database = Name,
            Username = User,
            Timeout = 3,
            CommandTimeout = 10,
            // Never include the password in logged connection strings or exceptions.
            IncludeErrorDetail = false,
            // The chiseled runtime image has no Kerberos library; the stack uses passwords only.
            GssEncryptionMode = GssEncryptionMode.Disable,
            ApplicationName = "identity-service",
        };
        if (File.Exists(PasswordFile))
        {
            builder.Password = File.ReadAllText(PasswordFile).Trim();
        }

        return builder.ConnectionString;
    }

    /// <summary>True when a connection can be opened within <paramref name="timeout"/>.</summary>
    public async Task<bool> CanConnectAsync(TimeSpan timeout, CancellationToken cancellationToken)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        cts.CancelAfter(timeout);
        try
        {
            await using var connection = new NpgsqlConnection(ConnectionString());
            await connection.OpenAsync(cts.Token).ConfigureAwait(false);
            return true;
        }
        catch (Exception exception) when (exception is NpgsqlException or OperationCanceledException or TimeoutException or System.Net.Sockets.SocketException)
        {
            return false;
        }
    }
}
