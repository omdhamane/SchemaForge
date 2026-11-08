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
call :step unit       pnpm test
call :step engine-lint  uv run --directory services/schema-engine ruff check .
call :step engine-format uv run --directory services/schema-engine ruff format --check .
call :step engine-types uv run --directory services/schema-engine mypy src tests
call :step engine-tests uv run --directory services/schema-engine pytest -q

if /i "%~1"=="full" (
  call :step build          pnpm build
  call :step e2e            pnpm --filter web e2e
  call :step compose-up     docker compose up --build -d --wait
  call :step verify-stack   node infra/compose/verify-stack.mjs
  call :step e2e-container  pnpm --filter web e2e:container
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
