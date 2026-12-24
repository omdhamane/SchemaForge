using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ProjectService.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// Feature 015: permanent delete of a project. The runtime role still can't delete or change
    /// revisions (SC-009 of feature 004); <c>delete_project</c> runs as the migration role
    /// (<c>SECURITY DEFINER</c>) and removes exactly one project of one owner with all its
    /// revisions. No table changes, so the model snapshot is unchanged.
    /// </summary>
    [DbContext(typeof(ProjectsDbContext))]
    [Migration("20261223120000_DeleteProject")]
    public partial class DeleteProject : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                CREATE FUNCTION delete_project(p_owner uuid, p_project uuid) RETURNS boolean
                    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
                BEGIN
                    PERFORM 1 FROM projects WHERE id = p_project AND owner_id = p_owner FOR UPDATE;
                    IF NOT FOUND THEN
                        RETURN false;
                    END IF;
                    DELETE FROM revisions WHERE project_id = p_project;
                    DELETE FROM projects WHERE id = p_project AND owner_id = p_owner;
                    RETURN true;
                END;
                $$;
                """);
            migrationBuilder.Sql("REVOKE ALL ON FUNCTION delete_project(uuid, uuid) FROM PUBLIC;");
            migrationBuilder.Sql("GRANT EXECUTE ON FUNCTION delete_project(uuid, uuid) TO projects_app;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP FUNCTION IF EXISTS delete_project(uuid, uuid);");
        }
    }
}
