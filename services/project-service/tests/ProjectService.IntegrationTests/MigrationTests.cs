using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using ProjectService.Api.Hosting;
using ProjectService.IntegrationTests.Support;

namespace ProjectService.IntegrationTests;

/// <summary>
/// T021: the initial migration creates exactly the tables and indexes of data-model §2, and the
/// runtime role can't change or delete revisions or create tables (SC-009, research R2).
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
    public void Migrations_ApplyAsTheOwner() => Assert.Equal(0, database.MigrationExitCode);

    [Fact]
    public async Task Migrations_AreIdempotent() =>
        Assert.Equal(0, await Migrations.ApplyAsync(database.Owner, NullLogger.Instance));

    [Fact]
    public async Task Schema_HasExactlyTheDataModelTablesAndIndexes()
    {
        await using var connection = await Open();
        var tables = await Strings(connection, "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> '__EFMigrationsHistory' ORDER BY 1");
        Assert.Equal(["projects", "revisions"], tables);
        var indexes = await Strings(connection, "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'");
        Assert.Contains("ix_projects_owner_updated", indexes);
        Assert.Contains("PK_revisions", indexes);
    }

    [Theory]
    [InlineData("UPDATE revisions SET kind = 'manual'")]
    [InlineData("DELETE FROM revisions")]
    [InlineData("TRUNCATE revisions")]
    [InlineData("DELETE FROM projects")]
    [InlineData("CREATE TABLE extra (id int)")]
    [InlineData("ALTER TABLE projects ADD COLUMN extra int")]
    [InlineData("DROP TABLE revisions")]
    public async Task AppRole_CannotChangeHistoryOrSchema(string sql)
    {
        await using var connection = await Open();
        await using var command = new NpgsqlCommand(sql, connection);
        var error = await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteNonQueryAsync());
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, error.SqlState);
    }

    [Fact]
    public async Task AppRole_CanDeleteOnlyThroughDeleteProject_ForTheGivenOwner()
    {
        await using var connection = await Open();
        await using var transaction = await connection.BeginTransactionAsync();
        const string insert = """
            INSERT INTO projects (id, owner_id, name, created_at, updated_at, latest_revision, latest_hash)
                VALUES ('00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-0000000000a1', 'Delete check', now(), now(), 1, decode('00', 'hex'));
            INSERT INTO revisions (project_id, number, kind, document, content_hash, size_bytes, created_at)
                VALUES ('00000000-0000-7000-8000-0000000000d1', 1, 'create', '{}', decode('00', 'hex'), 2, now());
            """;
        await using (var command = new NpgsqlCommand(insert, connection, transaction))
        {
            await command.ExecuteNonQueryAsync();
        }

        async Task<bool> Delete(string owner)
        {
            await using var command = new NpgsqlCommand($"SELECT delete_project('{owner}', '00000000-0000-7000-8000-0000000000d1')", connection, transaction);
            return (bool)(await command.ExecuteScalarAsync())!;
        }

        Assert.False(await Delete("00000000-0000-7000-8000-0000000000b2"));
        Assert.True(await Delete("00000000-0000-7000-8000-0000000000a1"));
        await using var count = new NpgsqlCommand("SELECT count(*) FROM revisions WHERE project_id = '00000000-0000-7000-8000-0000000000d1'", connection, transaction);
        Assert.Equal(0L, (long)(await count.ExecuteScalarAsync())!);
        await transaction.RollbackAsync();
    }

    [Fact]
    public async Task AppRole_CanCreateProjectsAndAppendRevisions()
    {
        await using var connection = await Open();
        await using var transaction = await connection.BeginTransactionAsync();
        const string sql = """
            INSERT INTO projects (id, owner_id, name, created_at, updated_at, latest_revision, latest_hash)
                VALUES ('00000000-0000-7000-8000-000000000001', gen_random_uuid(), 'Grant check', now(), now(), 1, decode('00', 'hex'));
            INSERT INTO revisions (project_id, number, kind, document, content_hash, size_bytes, created_at)
                VALUES ('00000000-0000-7000-8000-000000000001', 1, 'create', '{}', decode('00', 'hex'), 2, now());
            UPDATE projects SET name = 'Renamed' WHERE id = '00000000-0000-7000-8000-000000000001';
            """;
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        await command.ExecuteNonQueryAsync();
        await transaction.RollbackAsync();
    }

    [Theory]
    [InlineData("INSERT INTO revisions (project_id, number, kind, document, content_hash, size_bytes, created_at) VALUES (gen_random_uuid(), 1, 'other', '{}', decode('00', 'hex'), 2, now())")]
    [InlineData("INSERT INTO projects (id, owner_id, name, created_at, updated_at, latest_revision, latest_hash) VALUES (gen_random_uuid(), gen_random_uuid(), '', now(), now(), 1, decode('00', 'hex'))")]
    public async Task Constraints_RefuseInvalidRows(string sql)
    {
        await using var connection = await Open();
        await using var command = new NpgsqlCommand(sql, connection);
        var error = await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteNonQueryAsync());
        Assert.Contains(error.SqlState, new[] { PostgresErrorCodes.CheckViolation, PostgresErrorCodes.ForeignKeyViolation });
    }
}
