@echo off
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  python apply_update.py
) else (
  py -3 apply_update.py
)
pause
