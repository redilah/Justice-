@echo off
title Justice King v2.0 - Asisten Desktop Lokal
color 0f
cls
echo =====================================================================
echo                 JUSTICE KING v2.0 - WINDOWS LOCAL AGENT
echo =====================================================================
echo  [V] Native Host : C# STA Persisten (SendInput OUR_TAG + UIA Layered)
echo  [V] Keamanan    : Kill-Switch Esc 2x, Dry-Run, Risk Gate ID+EN
echo  [V] Suara       : AudioWorklet + Adaptive VAD + Groq/ONNX Bilingual
echo  [V] Dashboard   : Apple Design Pure White ("Buka dashboard")
echo =====================================================================
echo.
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [X] ERROR: Node.js tidak ditemukan!
    pause
    exit /b 1
)

echo [OK] Menjalankan Justice King v2.0...
npm start
if %errorlevel% neq 0 (
    echo [Info] Menjalankan mode server lokal (tanpa Electron)...
    node server.js
)
pause
