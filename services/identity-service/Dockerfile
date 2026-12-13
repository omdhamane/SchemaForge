# SchemaForge identity-service (feature 004; research R15).
# Build context: the repository root (`docker compose build identity-service`).

# Pinned by digest. The runtime is the chiseled ASP.NET image: no shell, no package manager.
ARG SDK_IMAGE=mcr.microsoft.com/dotnet/sdk:10.0@sha256:aff8e56307cc2389d1b07d60a2d9512402361d445be6e24630e1edf89ae50bcd
ARG RUNTIME_IMAGE=mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled@sha256:2721816bf06e13da5a162a9e3ee759ae475697f75730e25cca647976034896e0

# ---------------------------------------------------------------------------------------------
# Build stage: restore from the committed lock files, then publish the Api project.
FROM ${SDK_IMAGE} AS build
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 CI=true
WORKDIR /src
COPY services/dotnet/ services/dotnet/
COPY services/identity-service/Directory.Build.props services/identity-service/Directory.Packages.props services/identity-service/global.json services/identity-service/
COPY services/identity-service/src/ services/identity-service/src/
WORKDIR /src/services/identity-service
RUN dotnet restore src/IdentityService.Api/IdentityService.Api.csproj --locked-mode  && dotnet publish src/IdentityService.Api/IdentityService.Api.csproj -c Release -o /out --no-restore -p:UseAppHost=false  && rm -f /out/*.pdb  && mkdir -p /mounts/sf-service /mounts/sf-keys /mounts/sf-db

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
ENTRYPOINT ["dotnet", "IdentityService.Api.dll"]
