using IdentityService.Api.Hosting;
using IdentityService.IntegrationTests.Support;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;

namespace IdentityService.IntegrationTests;

/// <summary>
/// T020: the initial migration creates exactly the tables and indexes of data-model §1, and the
/// runtime role has exactly the rights of the §1 role table (research R2).
/// </summary>
public sealed class MigrationTests(PostgresFixture database)
{
    private async Task<NpgsqlConnection> Open()
    {
        var connection = new NpgsqlConnection(database.App.ConnectionString());
        await connection.OpenAsync();
        return connection;
    }

    private static async Task<List<string>> Strings(NpgsqlConnection connection, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        await using var reader = await command.ExecuteReaderAsync();
        var values = new List<string>();
        while (await reader.ReadAsync())
        {
            values.Add(reader.GetString(0));
        }

        return values;
    }

    [Fact]
    public void Migrations_ApplyAsTheOwner()
    {
        Assert.Equal(0, database.MigrationExitCode);
    }

    [Fact]
    public async Task Migrations_AreIdempotent()
    {
        Assert.Equal(0, await Migrations.ApplyAsync(database.Owner, NullLogger.Instance));
    }

    [Fact]
    public async Task Schema_HasExactlyTheDataModelTables()
    {
        await using var connection = await Open();
        var tables = await Strings(connection, "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> '__EFMigrationsHistory' ORDER BY 1");
        Assert.Equal(["sessions", "sign_in_failures", "sign_up_attempts", "users"], tables);
    }

    [Fact]
    public async Task Schema_HasTheDataModelIndexes()
    {
        await using var connection = await Open();
        var indexes = await Strings(connection, "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'");
        Assert.Contains("ux_users_email_normalized", indexes);
        Assert.Contains("ux_sessions_token_hash", indexes);
        Assert.Contains("ix_sessions_user_id", indexes);
        Assert.Contains("ix_sign_in_failures_email_key", indexes);
        Assert.Contains("ix_sign_in_failures_client", indexes);
        Assert.Contains("ix_sign_up_attempts_client", indexes);
    }

    [Theory]
    [InlineData("CREATE TABLE extra (id int)")]
    [InlineData("DROP TABLE users")]
    [InlineData("ALTER TABLE users ADD COLUMN extra int")]
    [InlineData("DELETE FROM users")]
    [InlineData("DELETE FROM sessions")]
    [InlineData("TRUNCATE sign_in_failures")]
    [InlineData("SELECT * FROM \"__EFMigrationsHistory\"")]
    public async Task AppRole_IsRefusedEverythingBeyondItsGrants(string sql)
    {
        await using var connection = await Open();
        await using var command = new NpgsqlCommand(sql, connection);
        var error = await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteNonQueryAsync());
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, error.SqlState);
    }

    [Fact]
    public async Task AppRole_CanUseItsGrantedRights()
    {
        await using var connection = await Open();
        await using var transaction = await connection.BeginTransactionAsync();
        const string sql = """
            INSERT INTO users (id, email, email_normalized, password_hash, created_at)
                VALUES (gen_random_uuid(), 'Grant@Example.com', 'grant-check@example.com', 'x', now());
            UPDATE users SET password_hash = 'y' WHERE email_normalized = 'grant-check@example.com';
            INSERT INTO sign_in_failures (email_key, client_address, failed_at) VALUES (decode('00', 'hex'), '127.0.0.1', now());
            DELETE FROM sign_in_failures WHERE client_address = '127.0.0.1';
            INSERT INTO sign_up_attempts (client_address, attempted_at) VALUES ('127.0.0.1', now());
            DELETE FROM sign_up_attempts WHERE client_address = '127.0.0.1';
            """;
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        await command.ExecuteNonQueryAsync();
        await transaction.RollbackAsync();
    }
}
