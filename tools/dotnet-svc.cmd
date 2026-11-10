@echo off
rem Runs one dotnet command inside a .NET service directory, so that service's global.json (SDK
rem version and the Microsoft.Testing.Platform test runner) applies (feature 004, T007).
rem Usage: tools\dotnet-svc.cmd identity-service "test --solution IdentityService.slnx"
setlocal
pushd "%~dp0..\services\%~1" || exit /b 1
dotnet %~2
set RC=%ERRORLEVEL%
popd
exit /b %RC%
