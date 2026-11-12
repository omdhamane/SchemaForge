# SchemaForge sandbox-orchestrator (feature 005; research R1, R8). Build context: the repository
# root (`docker compose build sandbox-orchestrator`). The same image runs the one-shot
# sandbox-secrets job (`--render-secrets`, T022).

# Pinned by digest, as project-service. The runtime is the chiseled ASP.NET image: no shell, no
# package manager.
ARG SDK_IMAGE=mcr.microsoft.com/dotnet/sdk:10.0@sha256:212fe4cb74627d5adf9817a4088906ae3edff1bd853bb27565d4b46731efe61e
ARG RUNTIME_IMAGE=mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled@sha256:f2557fb81b1cfcfdfcde9d3bf247ed60b2cd38f00a88153f61e34737fab8ade7

# ---------------------------------------------------------------------------------------------
# Build stage: restore from the committed lock files, then publish the Api project.
FROM ${SDK_IMAGE} AS build
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 CI=true
WORKDIR /src
COPY services/dotnet/ services/dotnet/
COPY services/sandbox-orchestrator/Directory.Build.props services/sandbox-orchestrator/Directory.Packages.props services/sandbox-orchestrator/global.json services/sandbox-orchestrator/
COPY packages/contracts/generated/dotnet/ packages/contracts/generated/dotnet/
COPY packages/contracts/asyncapi/schemas/ packages/contracts/asyncapi/schemas/
COPY services/sandbox-orchestrator/src/ services/sandbox-orchestrator/src/
WORKDIR /src/services/sandbox-orchestrator
RUN dotnet restore src/SandboxOrchestrator.Api/SandboxOrchestrator.Api.csproj --locked-mode \
 && dotnet publish src/SandboxOrchestrator.Api/SandboxOrchestrator.Api.csproj -c Release -o /out --no-restore -p:UseAppHost=false \
 && rm -f /out/*.pdb \
 && mkdir -p /mounts/sf-service /mounts/sf-keys /mounts/sf-project-service /mounts/sf-schema-engine /mounts/sf-queue /mounts/sf-state \
      /mounts/sf-queue-credentials /mounts/sf-state-credentials /mounts/sf-queue-config /mounts/sf-state-config

# ---------------------------------------------------------------------------------------------
# Runtime stage. Mount points are owned by 10001, so new named volumes inherit that owner (as for
# the engine's credential volume, ADR-0007). The broker and Redis configuration templates are
# rendered by --render-secrets.
FROM ${RUNTIME_IMAGE} AS runtime
COPY --from=build --chown=10001:10001 /mounts/ /run/
WORKDIR /app
COPY --from=build /out/ ./
COPY infra/rabbitmq/ /app/templates/rabbitmq/
COPY infra/redis/ /app/templates/redis/
ENV PORT=8080 ASPNETCORE_HTTP_PORTS= DOTNET_EnableDiagnostics=0
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["dotnet", "SandboxOrchestrator.Api.dll"]
