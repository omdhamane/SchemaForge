@echo off
rem SchemaForge: run every local check once and write the results to verify-result.txt.
rem Usage (from the repository root):  tools\verify.cmd         quick: static checks + unit tests
rem                                    tools\verify.cmd full    also build, e2e and the Compose stack
rem Each step runs even if an earlier one fails; the summary at the end lists PASS/FAIL per step.
setlocal EnableDelayedExpansion
cd /d "%~dp0.."
set OUT=verify-result.txt
set SUMMARY=
> "%OUT%" echo SchemaForge verify %DATE% %TIME% (mode: %~1)

call :step format     pnpm format:check
call :step lint       pnpm lint
call :step typecheck  pnpm typecheck
call :step contracts  pnpm contracts:check
call :step release-compose node infra/compose/make-release-compose.mjs --check
call :step unit       pnpm test
call :step engine-lint  uv run --directory services/schema-engine ruff check .
call :step engine-format uv run --directory services/schema-engine ruff format --check .
call :step engine-types uv run --directory services/schema-engine mypy src tests
call :step engine-tests uv run --directory services/schema-engine pytest -q
rem .NET services (feature 004, T007). Each runs in its own directory so its global.json applies.
rem dotnet-test builds with analyzers as errors and runs every test project; integration tests use
rem Testcontainers and need Docker. The coverage step gates Domain + Application at 80 % (V.2).
call :step identity-format   tools\dotnet-svc.cmd identity-service "format IdentityService.slnx --verify-no-changes"
call :step identity-test     tools\dotnet-svc.cmd identity-service "test --solution IdentityService.slnx -c Release"
call :step identity-coverage tools\dotnet-svc.cmd identity-service "test --project tests/IdentityService.UnitTests -c Release --coverlet --coverlet-include [IdentityService.Domain]* --coverlet-include [IdentityService.Application]* --coverlet-threshold 80 --coverlet-threshold-type line"
call :step project-format    tools\dotnet-svc.cmd project-service "format ProjectService.slnx --verify-no-changes"
call :step project-test      tools\dotnet-svc.cmd project-service "test --solution ProjectService.slnx -c Release --max-parallel-test-modules 1"
call :step project-coverage  tools\dotnet-svc.cmd project-service "test --project tests/ProjectService.UnitTests -c Release --coverlet --coverlet-include [ProjectService.Domain]* --coverlet-include [ProjectService.Application]* --coverlet-threshold 80 --coverlet-threshold-type line"
rem Feature 005 (T007): the sandbox orchestrator and worker, same steps as the 004 services.
call :step orchestrator-format   tools\dotnet-svc.cmd sandbox-orchestrator "format SandboxOrchestrator.slnx --verify-no-changes"
call :step orchestrator-test     tools\dotnet-svc.cmd sandbox-orchestrator "test --solution SandboxOrchestrator.slnx -c Release --max-parallel-test-modules 1"
call :step orchestrator-coverage tools\dotnet-svc.cmd sandbox-orchestrator "test --project tests/SandboxOrchestrator.UnitTests -c Release --coverlet --coverlet-include [SandboxOrchestrator.Domain]* --coverlet-include [SandboxOrchestrator.Application]* --coverlet-threshold 80 --coverlet-threshold-type line"
call :step worker-format   tools\dotnet-svc.cmd sandbox-worker "format SandboxWorker.slnx --verify-no-changes"
call :step worker-test     tools\dotnet-svc.cmd sandbox-worker "test --solution SandboxWorker.slnx -c Release --max-parallel-test-modules 1"
call :step worker-coverage tools\dotnet-svc.cmd sandbox-worker "test --project tests/SandboxWorker.UnitTests -c Release --coverlet --coverlet-include [SandboxWorker.Domain]* --coverlet-include [SandboxWorker.Application]* --coverlet-threshold 80 --coverlet-threshold-type line"

if /i "%~1"=="full" (
  call :step build          pnpm build
  call :step e2e            pnpm --filter web e2e
  rem Automated runs come from one address, so they raise the per-client sign-in and sign-up
  rem limits (research R7). Process environment only: a user's .env is never written, and shell
  rem variables take precedence over it for these keys.
  set SF_SIGN_UP_LIMIT_PER_HOUR=1000
  set SF_SIGN_IN_CLIENT_FAILURE_LIMIT=1000
  set SF_AUTH_RATE_LIMIT_PER_MINUTE=1000
  set SF_SANDBOX_RATE_LIMIT_PER_MINUTE=1000
  set SF_SANDBOX_WORKSHEET_RATE_LIMIT_PER_MINUTE=1000
  call :step compose-up     docker compose up --build -d --wait
  call :step verify-stack   node infra/compose/verify-stack.mjs
  call :step verify-isolation node infra/compose/verify-isolation.mjs
  call :step verify-sandbox node infra/compose/verify-sandbox.mjs
  call :step e2e-container  pnpm --filter web e2e:container
  call :step sandbox-scan   node infra/compose/verify-sandbox.mjs --scan-only
  rem Restart identity-service without the test limits and check the defaults are active (T007).
  set SF_SIGN_UP_LIMIT_PER_HOUR=
  set SF_SIGN_IN_CLIENT_FAILURE_LIMIT=
  set SF_AUTH_RATE_LIMIT_PER_MINUTE=
  set SF_SANDBOX_RATE_LIMIT_PER_MINUTE=
  set SF_SANDBOX_WORKSHEET_RATE_LIMIT_PER_MINUTE=
  call :step compose-defaults docker compose up -d --wait identity-service api-gateway sandbox-orchestrator
  call :step verify-limits  node infra/compose/verify-stack.mjs --limits
  call :step compose-down   docker compose down
)

>> "%OUT%" echo.
>> "%OUT%" echo ===== SUMMARY =====
for %%S in (!SUMMARY!) do >> "%OUT%" echo %%S
type "%OUT%" | findstr /b /c:"=====" /c:"PASS" /c:"FAIL"
exit /b 0

:step
set NAME=%~1
shift
set CMD=
:collect
if "%~1"=="" goto run
set CMD=!CMD! %1
shift
goto collect
:run
>> "%OUT%" echo.
>> "%OUT%" echo ===== %NAME%:%CMD% =====
call %CMD% >> "%OUT%" 2>&1
if errorlevel 1 (set SUMMARY=!SUMMARY! FAIL:%NAME%) else (set SUMMARY=!SUMMARY! PASS:%NAME%)
exit /b 0
