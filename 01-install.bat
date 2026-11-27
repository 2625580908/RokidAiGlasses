@echo off
cd /d "%~dp0"
call npm install --registry=https://registry.npmmirror.com
pause
