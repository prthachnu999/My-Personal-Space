@echo off
chcp 65001 >nul
title Kirito Companion Server V10.6 (DoH + yt-dlp + Social)
cd /d "%~dp0"
echo ========================================================
echo   KIRITO COMPANION SERVER V10.6 (Local Bridge)
echo   URL: http://127.0.0.1:8765
echo ========================================================

set "PY_EXE="
if exist "%~dp0.venv\Scripts\python.exe" set "PY_EXE=%~dp0.venv\Scripts\python.exe"
if not defined PY_EXE if exist "d:\MyProject\อ่านและเล่าเรื่อง\.venv\Scripts\python.exe" set "PY_EXE=d:\MyProject\อ่านและเล่าเรื่อง\.venv\Scripts\python.exe"

if defined PY_EXE (
    "%PY_EXE%" companion\kirito_dl.py --server
) else (
    where py >nul 2>&1
    if %errorlevel%==0 (
        py companion\kirito_dl.py --server
    ) else (
        python companion\kirito_dl.py --server
    )
)
pause
