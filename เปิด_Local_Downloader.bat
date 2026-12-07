@echo off
chcp 65001 >nul
title Kirito Companion Server V10.5 (DoH + yt-dlp)
cd /d "%~dp0"
echo ========================================================
echo   KIRITO COMPANION SERVER V10.5 (Local Bridge)
echo   URL: http://127.0.0.1:8765
echo ========================================================
python companion\kirito_dl.py --server
pause
