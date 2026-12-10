@echo off
chcp 65001 >nul
title GapYar - Local RAG Chat
cd /d "%~dp0"
echo ========================================
echo  GapYar - Local RAG Chat
echo ========================================
echo.
echo Starting server at http://127.0.0.1:18080
echo Press Ctrl+C to stop.
echo.
if not exist "%~dp0bin\node.exe" (
  echo [ERROR] bin\node.exe not found. The package is incomplete.
  pause
  exit /b 1
)
"%~dp0bin\node.exe" "%~dp0server\index.js"
