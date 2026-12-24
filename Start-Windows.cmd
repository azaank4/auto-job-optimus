@echo off
rem auto-job-optimus: double-click this file to install what is needed and open the setup page (docs/START-HERE.md).
rem Network use: only "winget install OpenJS.NodeJS.LTS" (when you agree to install Node.js) and "npm ci" (the project's packages).
setlocal
cd /d "%~dp0"
title auto-job-optimus
echo.
echo  auto-job-optimus
echo.
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(+process.versions.node.split('.')[0] >= 20 ? 0 : 1)"
if errorlevel 1 goto oldnode
goto deps
:nonode
echo  Node.js is not installed. This tool needs it: it is the free program that runs the tool.
goto offer
:oldnode
echo  Your Node.js is too old. This tool needs version 20 or newer.
goto offer
:offer
echo.
where winget >nul 2>nul
if errorlevel 1 goto manual
echo  It can be installed now with winget, the installer that comes with Windows.
echo  Windows may ask for your permission: Node.js installs for all users, so it needs that once.
choice /C YN /M " Install Node.js now"
if errorlevel 2 goto manual
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
if errorlevel 1 goto manual
echo  Node.js is installed. Close this window and double-click Start-Windows.cmd again.
pause
exit /b 0
:manual
echo  Please install Node.js: your browser now opens https://nodejs.org/en/download
echo  Download the "Windows Installer" .msi for the LTS version, open it, click Next until it is finished,
echo  then double-click Start-Windows.cmd again.
start "" "https://nodejs.org/en/download"
pause
exit /b 1
:deps
node bin\deps-ok.js
if not errorlevel 1 goto start
echo  Installing the tool's packages. The first time this takes a few minutes...
call npm ci --no-audit --no-fund
if errorlevel 1 goto npmfail
:start
node bin\autoapply.js web
if errorlevel 1 goto startfail
pause
exit /b 0
:npmfail
echo  The packages could not be installed. Check that this computer is online, then double-click Start-Windows.cmd again.
pause
exit /b 1
:startfail
echo  The setup page could not start. The message above says why. See docs\START-HERE.md.
pause
exit /b 1
