@echo off
title Adarsh Billing - Backup PC setup
where git >nul 2>nul
if errorlevel 1 (
  echo Git is not installed. Opening the download page - install it, then double-click DR-Setup again.
  start "" https://git-scm.com/download/win
  pause
  exit /b 1
)
if not exist "C:\AdarshDR\app\.git" (
  mkdir C:\AdarshDR 2>nul
  git clone https://github.com/adarsh8traders/adarsh-billing.git C:\AdarshDR\app
  if errorlevel 1 ( echo Could not download the app code. Check the internet. & pause & exit /b 1 )
) else (
  git -C C:\AdarshDR\app pull -q
)
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\AdarshDR\app\dr\setup.ps1"
pause
