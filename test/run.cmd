@echo off
rem Runs the tests: test\run.cmd   (or one file: test\run.cmd test\plain.test.js)
rem Uses Node if it's installed, otherwise the copy of Node that ships inside VS Code.
setlocal
cd /d "%~dp0.."
set "FILES=%*"
if "%FILES%"=="" set "FILES=test/*.test.js"

where node >nul 2>nul || goto :vscode
node --test --test-reporter=spec %FILES%
exit /b %errorlevel%

:vscode
set "CODE=%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe"
if not exist "%CODE%" set "CODE=%ProgramFiles%\Microsoft VS Code\Code.exe"
if not exist "%CODE%" (
  echo Could not find Node.js or VS Code.
  exit /b 1
)
set ELECTRON_RUN_AS_NODE=1
"%CODE%" --test --test-reporter=spec %FILES%
exit /b %errorlevel%
