# SchemaForge project-service (feature 004; research R15).
# Build context: the repository root (`docker compose build project-service`).

# Pinned by digest. The runtime is the chiseled ASP.NET image: no shell, no package manager.
ARG SDK_IMAGE=mcr.microsoft.com/dotnet/sdk:10.0@sha256:bef136a371963aaa46ec97882845ef6f54dec15728bb4b128b1c2a400ffbc9b4
ARG RUNTIME_IMAGE=mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled@sha256:7c625e44e5d588b4d7b2a913e94ca4bd5098ce47442da404829e4c7936a764e1

# ---------------------------------------------------------------------------------------------
# Build stage: restore from the committed lock files, then publish the Api project.
FROM ${SDK_IMAGE} AS build
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 CI=true
WORKDIR /src
COPY services/dotnet/ services/dotnet/
COPY services/project-service/Directory.Build.props services/project-service/Directory.Packages.props services/project-service/global.json services/project-service/
COPY packages/contracts/canonical-schema/ packages/contracts/canonical-schema/
COPY services/project-service/src/ services/project-service/src/
WORKDIR /src/services/project-service
RUN dotnet restore src/ProjectService.Api/ProjectService.Api.csproj --locked-mode  && dotnet publish src/ProjectService.Api/ProjectService.Api.csproj -c Release -o /out --no-restore -p:UseAppHost=false  && rm -f /out/*.pdb  && mkdir -p /mounts/sf-service /mounts/sf-keys /mounts/sf-db

# ---------------------------------------------------------------------------------------------
# Runtime stage. The mount points are owned by 10001 so new named volumes inherit that owner
# (as for the engine's credential volume, ADR-0007).
FROM ${RUNTIME_IMAGE} AS runtime
COPY --from=build --chown=10001:10001 /mounts/ /run/
WORKDIR /app
COPY --from=build /out/ ./
ENV PORT=8080 ASPNETCORE_HTTP_PORTS= DOTNET_EnableDiagnostics=0
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["dotnet", "ProjectService.Api.dll"]
