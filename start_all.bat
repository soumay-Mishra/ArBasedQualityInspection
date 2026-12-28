@echo off
setlocal
title VisionInspect AR Launcher
set "ROOT=%~dp0"
for %%I in ("%ROOT%.") do set "ROOT=%%~fI"

set "WEB_SCHEME=http"
if exist "%ROOT%\frontend\cert.pem" if exist "%ROOT%\frontend\key.pem" set "WEB_SCHEME=https"

rem first port the frontend can actually bind (3000 may be taken by another program or reserved by Windows)
set "WEB_PORT="
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "foreach ($p in 3000,3100,3200,5173) { try { $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $p); $l.Start(); $l.Stop(); $p; break } catch {} }"`) do set "WEB_PORT=%%P"
if not defined WEB_PORT (
  echo No free port among 3000, 3100, 3200, 5173 for the frontend. Close the program using port 3000 and retry.
  pause
  exit /b 1
)

rem first free backend port (8000 may be used by another program: the app then could not load anything)
set "API_PORT="
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "foreach ($p in 8000,8010,8020,8800) { try { $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $p); $l.Start(); $l.Stop(); $p; break } catch {} }"`) do set "API_PORT=%%P"
if not defined API_PORT (
  echo No free port among 8000, 8010, 8020, 8800 for the backend. Close the program using port 8000 and retry.
  pause
  exit /b 1
)
set "BACKEND_PORT=%API_PORT%"

set "LAN_IP="
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "$route = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1; if ($route) { Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex -AddressState Preferred | Where-Object { $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1 -ExpandProperty IPAddress }"`) do set "LAN_IP=%%I"
if not defined LAN_IP set "LAN_IP=127.0.0.1"

echo ========================================================
echo   Launching VisionInspect AR (e-Clip digital twin inspection)
echo ========================================================
echo.
echo 1. Launching Backend on http://0.0.0.0:%API_PORT% ...
rem /d sets the working folder (no nested quotes: the project path contains a space)
start "VisionInspect AR - Backend (%API_PORT%)" /d "%ROOT%" cmd /k python -m uvicorn backend.app.main:app --host 0.0.0.0 --port %API_PORT% --reload
echo 2. Launching Frontend on %WEB_SCHEME%://0.0.0.0:%WEB_PORT% ...
start "VisionInspect AR - Frontend (%WEB_PORT%)" /d "%ROOT%\frontend" cmd /k npm run dev -- --host 0.0.0.0 --port %WEB_PORT% --strictPort
echo.
echo ========================================================
echo   Services are starting.
if not "%WEB_PORT%"=="3000" echo   NOTE: port 3000 is in use by another program, the frontend uses port %WEB_PORT%.
if not "%API_PORT%"=="8000" echo   NOTE: port 8000 is in use by another program, the backend uses port %API_PORT%.
echo   - PC Browser:     %WEB_SCHEME%://localhost:%WEB_PORT%
echo   - Phone/Tablet:   %WEB_SCHEME%://%LAN_IP%:%WEB_PORT%
echo   - Android app:    http://%LAN_IP%:%API_PORT%/download/VisionInspectAR.apk  (open in Chrome on the phone, install)
echo.
echo   Open the phone link on the same Wi-Fi network.
if /i "%WEB_SCHEME%"=="https" echo   Accept/trust the development certificate if prompted.
if "%LAN_IP%"=="127.0.0.1" echo   No LAN IPv4 route was detected; the phone link will not be reachable.
echo   Camera access on phones requires HTTPS and browser permission.
echo ========================================================
timeout /t 5
endlocal
