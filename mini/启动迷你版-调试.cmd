@echo off
rem Bookmark Pet Mini launcher (visible console, for troubleshooting)
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0main.ps1"
if errorlevel 1 pause
