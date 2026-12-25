@echo off
setlocal
title SmartPark Intelligent Parking System
cd /d "%~dp0"

echo =================================================================
echo       SmartPark Intelligent Parking Management System
echo =================================================================
echo.

:: Check if Node.js is installed
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not found in your system PATH.
    echo Please install Node.js v22.5+ ^(recommended: Node 24 LTS^) from https://nodejs.org/
    echo.
    pause
    exit /b 1
)

:: Check built-in SQLite support (introduced in Node.js v22.5+)
node -e "require('node:sqlite')" >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Your Node.js version does not support built-in node:sqlite.
    for /f "delims=" %%v in ('node -v') do echo Detected Node.js version: %%v
    echo Please upgrade to Node.js v22.5+ from https://nodejs.org/ to run SmartPark.
    echo.
    pause
    exit /b 1
)

:: Check if dependencies are installed
if not exist "node_modules\" (
    echo [INFO] First-time setup: Installing required dependencies...
    call npm install
    if %errorlevel% neq 0 (
        echo [ERROR] npm install failed. Please check your network connection.
        echo.
        pause
        exit /b 1
    )
    echo.
)

:: Check if port 5000 is already occupied
netstat -ano | findstr ":5000 " | findstr "LISTENING" >nul 2>nul
if %errorlevel% equ 0 (
    echo [WARNING] Port 5000 is already in use by another process.
    echo Run stop.bat first if you want to restart the SmartPark server.
    echo Opening http://localhost:5000 in your browser...
    start http://localhost:5000
    echo.
    pause
    exit /b 0
)

echo [INFO] Starting SmartPark Server on port 5000...
echo.
echo Application Endpoints:
echo   - Web Application:     http://localhost:5000
echo   - REST API Base:       http://localhost:5000/api
echo   - Health Check:        http://localhost:5000/api/health
echo   - WebSocket Server:    ws://localhost:5000/ws
echo.
echo Demo Accounts ^(Password for all: smartpark^):
echo   - Driver:              demo@smartpark.local
echo   - Attendant:           attendant@smartpark.local
echo   - Facility Manager:    manager@smartpark.local
echo   - Administrator:       admin@smartpark.local
echo.
echo =================================================================
echo [INFO] Opening default browser at http://localhost:5000 in 2s...
echo [INFO] Press Ctrl+C at any time in this window to stop the server.
echo =================================================================
echo.

:: Automatically open browser after short delay to allow server initialization
start "" cmd /c "ping 127.0.0.1 -n 3 >nul && start http://localhost:5000"

:: Call npm start so control returns to pause if the server exits with an error
call npm start
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] SmartPark server exited with error code %errorlevel%.
)

echo.
pause
