using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ProjectService.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class Initial : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "projects",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    archived_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    latest_revision = table.Column<int>(type: "integer", nullable: false),
                    latest_hash = table.Column<byte[]>(type: "bytea", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_projects", x => x.id);
                    table.CheckConstraint("ck_projects_latest_revision", "latest_revision >= 1");
                    table.CheckConstraint("ck_projects_name_length", "char_length(name) BETWEEN 1 AND 100");
                });

            migrationBuilder.CreateTable(
                name: "revisions",
                columns: table => new
                {
                    project_id = table.Column<Guid>(type: "uuid", nullable: false),
                    number = table.Column<int>(type: "integer", nullable: false),
                    kind = table.Column<string>(type: "text", nullable: false),
                    restored_from = table.Column<int>(type: "integer", nullable: true),
                    document = table.Column<string>(type: "text", nullable: false),
                    content_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    size_bytes = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_revisions", x => new { x.project_id, x.number });
                    table.CheckConstraint("ck_revisions_kind", "kind IN ('create', 'import', 'duplicate', 'manual', 'autosave', 'restore')");
                    table.CheckConstraint("ck_revisions_number", "number >= 1");
                    table.CheckConstraint("ck_revisions_size", "size_bytes BETWEEN 0 AND 10485760");
                    table.ForeignKey(
                        name: "fk_revisions_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_projects_owner_updated",
                table: "projects",
                columns: new[] { "owner_id", "updated_at" });

            // Runtime role rights (data-model §2, research R2, SC-009): revisions are append-only,
            // and there are no DDL rights. The migrator runs as projects_owner.
            migrationBuilder.Sql("GRANT SELECT, INSERT, UPDATE ON projects TO projects_app;");
            migrationBuilder.Sql("GRANT SELECT, INSERT ON revisions TO projects_app;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "revisions");

            migrationBuilder.DropTable(
                name: "projects");
        }
    }
}
