@echo off
title Stop SmartPark Server
cd /d "%~dp0"

echo =================================================================
echo       Stopping SmartPark Server (Port 5000)
echo =================================================================
echo.

powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 5000 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }" >nul 2>&1

echo [INFO] SmartPark server on port 5000 has been stopped.
echo.
ping 127.0.0.1 -n 3 >nul
