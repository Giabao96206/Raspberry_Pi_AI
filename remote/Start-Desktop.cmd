@echo off
title Vira Desktop
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows-desktop.ps1"
pause
