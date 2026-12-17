@echo off
title Adarsh Billing - Backup now
if /i "%~1"=="auto" (powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0backup.ps1" -Auto) else (powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0backup.ps1")
