@echo off
chcp 936 >nul
setlocal EnableExtensions
cd /d "%~dp0"
title 一掷千金 公网隧道
set "BATVER=1.3.2"
echo 一掷千金 公网隧道 v%BATVER%
echo.

if not exist "%~dp0公网隧道.ps1" goto :no_ps1

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0公网隧道.ps1"
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%

:no_ps1
echo [错误] 缺少 公网隧道.ps1，请重新解压完整的部署包
echo.
pause
exit /b 1
