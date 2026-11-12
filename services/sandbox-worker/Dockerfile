# SchemaForge sandbox-worker (feature 005; research R1, R10). Build context: the repository root
# (`docker compose build sandbox-worker`). No public API: health endpoints only, on the sandbox
# networks. It never has the Docker socket (IV.5, FR-014).

ARG SDK_IMAGE=mcr.microsoft.com/dotnet/sdk:10.0@sha256:212fe4cb74627d5adf9817a4088906ae3edff1bd853bb27565d4b46731efe61e
ARG RUNTIME_IMAGE=mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled@sha256:f2557fb81b1cfcfdfcde9d3bf247ed60b2cd38f00a88153f61e34737fab8ade7

FROM ${SDK_IMAGE} AS build
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 CI=true
WORKDIR /src
COPY services/dotnet/ services/dotnet/
COPY services/sandbox-worker/Directory.Build.props services/sandbox-worker/Directory.Packages.props services/sandbox-worker/global.json services/sandbox-worker/
COPY packages/contracts/generated/dotnet/ packages/contracts/generated/dotnet/
COPY packages/contracts/asyncapi/schemas/ packages/contracts/asyncapi/schemas/
COPY services/sandbox-worker/src/ services/sandbox-worker/src/
WORKDIR /src/services/sandbox-worker
RUN dotnet restore src/SandboxWorker.Host/SandboxWorker.Host.csproj --locked-mode \
 && dotnet publish src/SandboxWorker.Host/SandboxWorker.Host.csproj -c Release -o /out --no-restore -p:UseAppHost=false \
 && rm -f /out/*.pdb \
 && mkdir -p /mounts/sf-queue /mounts-db/sf-sandbox-db

FROM ${RUNTIME_IMAGE} AS runtime
COPY --from=build --chown=10001:10001 /mounts/ /run/
# sandbox-db-credential is shared with sandbox-db: whichever container Docker creates first gives
# the new volume its mount point's owner, so this one matches sandbox-db's (70:70, 0750); the
# worker reads the password through its supplementary group 70.
COPY --from=build --chown=70:70 --chmod=0750 /mounts-db/ /run/
WORKDIR /app
COPY --from=build /out/ ./
ENV PORT=8080 ASPNETCORE_HTTP_PORTS= DOTNET_EnableDiagnostics=0
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["dotnet", "SandboxWorker.Host.dll"]
