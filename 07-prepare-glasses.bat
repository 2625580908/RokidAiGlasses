@echo off
cd /d "%~dp0"
call npm run configure:lan
if errorlevel 1 goto end
call npm run check
if errorlevel 1 goto end
call npm run build
:end
pause
