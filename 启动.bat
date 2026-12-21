@echo off
chcp 936 >nul
setlocal EnableExtensions
cd /d "%~dp0"
title 一掷千金 现场服务

set "BATVER=1.3.2"
if not defined PORT set "PORT=8787"

echo ==========================================
echo    一掷千金 现场服务   v%BATVER%
echo ==========================================
echo.

rem ---------- 1 选择 Node ----------
set "NODE_EXE="
if exist "%~dp0runtime\node.exe" set "NODE_EXE=%~dp0runtime\node.exe"
if defined NODE_EXE goto :has_node
where node >nul 2>nul
if errorlevel 1 goto :err_no_node
node -e "process.exit(+process.versions.node.split('.')[0]>=18?0:1)" >nul 2>nul
if errorlevel 1 goto :err_old_node
set "NODE_EXE=node"

:has_node
echo [环境] Node 版本
"%NODE_EXE%" -v

rem ---------- 2 运行依赖 ----------
set "CHK=Promise.all([import('ws'),import('qrcode')]).then(()=>process.exit(0)).catch(()=>process.exit(1))"
"%NODE_EXE%" -e "%CHK%" >nul 2>nul
if not errorlevel 1 goto :has_deps
echo [环境] 运行依赖缺失，开始安装，需要联网，约 1 分钟
where npm >nul 2>nul
if errorlevel 1 goto :err_no_npm
call npm install --omit=dev --no-audit --no-fund
if errorlevel 1 goto :err_install
"%NODE_EXE%" -e "%CHK%" >nul 2>nul
if errorlevel 1 goto :err_install
echo [环境] 依赖安装完成

:has_deps
if not exist "dist\index.html" goto :err_no_dist

rem ---------- 3 端口占用 ----------
call :probe %PORT%
if not defined BUSY_PID goto :port_ok
set "BUSY_NAME="
for /f "tokens=1 delims=," %%n in ('tasklist /FI "PID eq %BUSY_PID%" /FO CSV /NH 2^>nul') do if not defined BUSY_NAME set "BUSY_NAME=%%~n"
if not defined BUSY_NAME set "BUSY_NAME=未知程序"
echo.
echo [注意] 端口 %PORT% 已被占用，本脚本不会复用旧服务
echo        占用进程 %BUSY_NAME%    PID %BUSY_PID%
echo.
echo        按 Y 结束旧进程后重新启动
echo        按 N 改用下一个空闲端口，从 8788 起
echo        20 秒无输入按 N 处理，不会卡住现场
echo.
choice /c YN /n /t 20 /d N /m "请选择 Y 或 N: "
if errorlevel 2 goto :next_port

echo [处理] 正在结束 PID %BUSY_PID%
taskkill /PID %BUSY_PID% /T /F >nul 2>nul
set "WAIT=0"
:wait_free
call :probe %PORT%
if not defined BUSY_PID goto :port_ok
set /a WAIT+=1
if %WAIT% GEQ 10 goto :kill_stuck
>nul ping -n 2 127.0.0.1
goto :wait_free

:kill_stuck
echo [注意] 旧进程仍未退出，改为换用其它端口
goto :next_port

:next_port
set "TRY_PORT=8788"
:scan_port
call :probe %TRY_PORT%
if not defined BUSY_PID goto :port_moved
set /a TRY_PORT+=1
if %TRY_PORT% LEQ 8800 goto :scan_port
goto :err_no_port

:port_moved
set "PORT=%TRY_PORT%"
echo [处理] 已改用端口 %PORT%

:port_ok
echo [环境] 端口 %PORT% 可用
echo.

rem ---------- 4 启动服务 ----------
echo [启动] 正在启动，服务就绪后自动打开大屏与后台
echo [提示] 关闭本窗口即停止服务
echo.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "$p=%PORT%; $u1='http://localhost:'+$p+'/'; $u2='http://localhost:'+$p+'/admin'; for($i=0;$i -lt 60;$i++){ try{ $c=New-Object Net.Sockets.TcpClient('127.0.0.1',$p); $c.Close(); Start-Process $u1; Start-Sleep -Milliseconds 800; Start-Process $u2; break }catch{ Start-Sleep -Milliseconds 500 } }"

"%NODE_EXE%" server\index.mjs
set "RC=%ERRORLEVEL%"
echo.
if not "%RC%"=="0" goto :err_run
echo 服务已停止，按任意键关闭窗口
pause >nul
exit /b 0

rem ---------- 错误出口 ----------
:err_no_node
echo.
echo [错误] 未找到 Node.js，包内也缺少 runtime\node.exe
echo        请确认压缩包已完整解压，或安装 Node.js 18 及以上版本
echo.
pause
exit /b 1

:err_old_node
echo.
echo [错误] Node.js 版本过低，需要 18 或更高版本
echo        请升级 Node.js 后重试
echo.
pause
exit /b 1

:err_no_npm
echo.
echo [错误] 运行依赖缺失，且未找到 npm，无法自动安装
echo        请改用完整部署包，包内已内置依赖与 runtime
echo.
pause
exit /b 1

:err_install
echo.
echo [错误] 依赖安装失败，请检查网络后重试
echo        也可直接使用完整部署包，无需联网
echo.
pause
exit /b 1

:err_no_dist
echo.
echo [错误] 缺少大屏构建产物 dist\index.html
echo        部署包可能解压不完整，请重新解压
echo.
pause
exit /b 1

:err_no_port
echo.
echo [错误] 8788 到 8800 端口均被占用，无法自动换端口
echo        请关闭占用端口的程序，或执行 set PORT=8899 后重试
echo.
pause
exit /b 1

:err_run
echo.
echo [错误] 服务异常退出，退出码 %RC%
echo        请双击 诊断.bat 查看具体原因
echo        常见原因：端口被占用、目录不可写、文件缺失
echo.
pause
exit /b 1

rem ---------- 子过程：探测端口占用 ----------
:probe
set "BUSY_PID="
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%~1 .*LISTENING"') do if not defined BUSY_PID set "BUSY_PID=%%p"
goto :eof
