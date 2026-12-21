# 《一掷千金》现场环境诊断（由 诊断.bat 调用）
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$script:fail = 0
function Head($n, $t) { Write-Host ''; Write-Host "[$n] $t" -ForegroundColor Cyan }
function Pass($t) { Write-Host "  [通过] $t" -ForegroundColor Green }
function Warn($t) { Write-Host "  [注意] $t" -ForegroundColor Yellow }
function Bad($t) { Write-Host "  [失败] $t" -ForegroundColor Red; $script:fail = $script:fail + 1 }

Write-Host '============================================'
Write-Host '  《一掷千金》现场环境诊断'
Write-Host '============================================'
Write-Host ("  目录：" + $root)

# 1. 路径
Head '1/8' '目录路径'
$pathText = (Get-Location).Path
if ($pathText -match '[^\x00-\x7F]') {
  Warn '路径含中文。所有脚本已按 UTF-8 处理，可正常运行；若遇到异常，建议解压到 D:\annual-game 这类纯英文路径。'
} else {
  Pass '路径不含中文'
}
if ($pathText -match ' ') {
  Warn '路径含空格。脚本已全部加引号，可正常运行；如遇异常可换到无空格路径。'
} else {
  Pass '路径不含空格'
}

# 2. Node
Head '2/8' 'Node.js 运行环境'
$bundled = Join-Path $root 'runtime\node.exe'
$nodeCmd = $null
if (Test-Path $bundled) {
  $nodeCmd = $bundled
  $v = (& $bundled -v) 2>$null
  Pass "使用包内 Node.js $v（现场电脑无需安装）"
} else {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) {
    $v = (& node -v) 2>$null
    $major = 0
    [void][int]::TryParse((($v -replace '^v', '') -split '\.')[0], [ref]$major)
    if ($major -ge 18) {
      $nodeCmd = 'node'
      Pass "系统 Node.js $v"
    } else {
      Bad "系统 Node.js 版本过低（$v），需要 18 或更高版本"
    }
  } else {
    Bad '未找到 Node.js，且部署包缺少 runtime\node.exe'
  }
}

# 3. 运行依赖
Head '3/8' '运行依赖'
$wsOk = Test-Path (Join-Path $root 'node_modules\ws\package.json')
$qrOk = Test-Path (Join-Path $root 'node_modules\qrcode\package.json')
$npmCmd = Get-Command npm -ErrorAction SilentlyContinue
if ($wsOk -and $qrOk) {
  Pass '依赖已内置（ws、qrcode）'
} else {
  if ($npmCmd) {
    Warn '依赖不完整，首次启动会自动执行 npm install（需要联网）'
  } else {
    Bad '依赖不完整且未找到 npm，无法自动安装'
  }
}

# 4. 端口
Head '4/8' '服务端口'
$port = 8787
if ($env:PORT) { [void][int]::TryParse($env:PORT, [ref]$port) }
$listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($listener) {
  $procIds = @($listener | Select-Object -ExpandProperty OwningProcess -Unique)
  $names = @()
  foreach ($procId in $procIds) {
    $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($p) { $names += ("$($p.ProcessName) (PID $procId)") }
  }
  Warn ("端口 $port 已被占用：" + ($names -join '、') + '。若这是上次未关闭的服务，请先关闭它的命令行窗口；否则可执行 set PORT=8788 后重新诊断。')
} else {
  Pass "端口 $port 空闲"
}

# 5. 当前服务进程与版本
Head '5/8' '当前服务进程与版本'
$apiVersion = $null
try {
  $stamp = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  $apiVersion = Invoke-RestMethod -Uri ("http://127.0.0.1:$port/api/version?t=" + $stamp) -TimeoutSec 3 -ErrorAction Stop
  Pass ("运行版本 v" + $apiVersion.version + " · 构建 " + $apiVersion.buildTime)
  if ($apiVersion.pid) {
    Pass ("服务进程 PID " + $apiVersion.pid + " · 启动目录 " + $apiVersion.cwd)
  } else {
    Warn '版本接口未返回进程信息，可能仍在跑旧版服务；请关闭旧进程并用最新包重启。'
  }
  if ($apiVersion.root) { Pass ("服务目录 " + $apiVersion.root + " · Node " + $apiVersion.node) }
} catch {
  Warn ("端口 $port 未监听或服务未就绪，无法读取运行版本")
}

if ($listener) {
  $procIds = @($listener | Select-Object -ExpandProperty OwningProcess -Unique)
  foreach ($procId in $procIds) {
    $procInfo = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $procId) -ErrorAction SilentlyContinue
    if ($procInfo) {
      Warn ("监听进程 " + $procInfo.Name + " (PID " + $procId + ")")
      if ($procInfo.CommandLine) { Write-Host ("         命令行：" + $procInfo.CommandLine) }
      if ($procInfo.ExecutablePath) { Write-Host ("         程序：" + $procInfo.ExecutablePath) }
      if ($apiVersion -and $apiVersion.pid -and ([int]$apiVersion.pid -ne [int]$procId)) {
        Warn ("接口 PID " + $apiVersion.pid + " 与端口监听 PID " + $procId + " 不一致，很可能有旧服务残留。")
      }
    }
  }
}

$localInfoFile = Join-Path $root 'build-info.json'
if ($apiVersion -and (Test-Path $localInfoFile)) {
  try {
    $localInfo = Get-Content $localInfoFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($localInfo.buildTime -and ($localInfo.buildTime -ne $apiVersion.buildTime)) {
      Warn ("磁盘构建 " + $localInfo.buildTime + " 与运行版本 " + $apiVersion.buildTime + " 不一致：替换文件后需重启服务，或点击页面角落的刷新提示。")
    } else {
      Pass '运行版本与当前目录 build-info.json 一致'
    }
  } catch {
    Warn 'build-info.json 读取失败，无法比对运行版本'
  }
} elseif ($listener) {
  Warn '端口有进程监听但无法读取版本接口，请确认是否旧版服务（建议关闭后用最新包重启）。'
}

# 6. 目录写权限
Head '6/8' '目录写权限'
$tmp = Join-Path $root ('.diag-' + [guid]::NewGuid().ToString('N') + '.tmp')
try {
  Set-Content -Path $tmp -Value 'ok' -Encoding ASCII -ErrorAction Stop
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
  Pass '当前目录可写（场次数据将写入 data\）'
} catch {
  Bad ('当前目录不可写：' + $_.Exception.Message + '。请把部署包解压到有写权限的目录，或右键以管理员身份运行。')
}

# 6. 大屏构建产物
Head '7/8' '大屏构建产物'
if ((Test-Path (Join-Path $root 'dist\index.html')) -and (Test-Path (Join-Path $root 'web\join\index.html'))) {
  Pass 'dist 与 web 端文件完整'
} else {
  Bad '缺少 dist 或 web 文件，部署包可能解压不完整，请重新解压'
}

# 7. 网络与公网地址
Head '8/8' '网络与公网地址'
$needNet = (-not (Test-Path $bundled)) -or (-not ($wsOk -and $qrOk))
if ($needNet) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $ok = $client.ConnectAsync('registry.npmjs.org', 443).Wait(4000)
    if ($ok) { Pass '可访问 npm 源（registry.npmjs.org:443）' } else { Warn '无法连接 npm 源，若依赖已内置则不影响使用' }
  } catch {
    Warn '无法连接 npm 源，若依赖已内置则不影响使用'
  } finally {
    $client.Close()
  }
} else {
  Pass '依赖与 Node 均已内置，无需联网即可启动'
}

if ($env:PUBLIC_BASE_URL) {
  Pass ("公网地址：$env:PUBLIC_BASE_URL")
} elseif (Test-Path (Join-Path $root 'data\public-base.txt')) {
  $pub = (Get-Content (Join-Path $root 'data\public-base.txt') -First 1).Trim()
  Pass ("公网地址（data\public-base.txt）：$pub")
} else {
  Warn '未配置公网地址，桌卡二维码将使用本机局域网 IP；如手机用蜂窝网络，请先运行「公网隧道.bat」或用云服务器方案。'
}

Write-Host ''
Write-Host '============================================'
if ($script:fail -eq 0) {
  Write-Host '  结论：环境正常，可以启动现场服务。' -ForegroundColor Green
  exit 0
} else {
  Write-Host ("  结论：发现 " + $script:fail + " 个必须处理的问题，请按上面的「失败」提示处理后重试。") -ForegroundColor Red
  exit 1
}
