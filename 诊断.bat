@echo off
chcp 936 >nul
setlocal EnableExtensions
cd /d "%~dp0"
title 一掷千金 环境诊断
set "BATVER=1.3.2"
echo 一掷千金 环境诊断 v%BATVER%
echo.

if not exist "%~dp0诊断.ps1" goto :no_ps1

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0诊断.ps1"
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="0" goto :diag_ok
echo 诊断完成：请先处理上面标记为失败的项目，再双击 启动.bat
goto :diag_end

:diag_ok
echo 诊断完成：可以双击 启动.bat 开始现场服务

:diag_end
echo.
pause
exit /b %RC%

:no_ps1
echo [错误] 缺少 诊断.ps1，请重新解压完整的部署包
echo.
pause
exit /b 1
