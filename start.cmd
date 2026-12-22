@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo Creating virtual environment...
    where py >nul 2>nul
    if errorlevel 1 (
        echo Python 3.11+ is required.
        exit /b 1
    )
    py -3.11 -m venv .venv 2>nul || py -3 -m venv .venv
    ".venv\Scripts\python.exe" -m pip install -r server\requirements.txt
)

if "%PORT%"=="" set PORT=80
if "%HOST%"=="" set HOST=0.0.0.0
echo Starting campus tour at http://%HOST%:%PORT%/ (LAN accessible)
".venv\Scripts\python.exe" server\app.py --host %HOST% --port %PORT%
