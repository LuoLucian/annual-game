# 《一掷千金》公网隧道（Cloudflare Quick Tunnel）
# 由 公网隧道.bat 调用：无需域名与账号，生成临时 https 地址，手机蜂窝网络可直接访问。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$port = 8787
if ($env:PORT) { [void][int]::TryParse($env:PORT, [ref]$port) }

Write-Host '============================================'
Write-Host '  《一掷千金》公网隧道（Cloudflare）'
Write-Host '============================================'
Write-Host ''

# 1. 服务必须已启动
$alive = $false
$client = New-Object System.Net.Sockets.TcpClient
try {
  $alive = $client.ConnectAsync('127.0.0.1', $port).Wait(1500)
} catch {
  $alive = $false
} finally {
  $client.Close()
}
if (-not $alive) {
  Write-Host "[错误] 本机 $port 端口没有服务在运行。" -ForegroundColor Red
  Write-Host '        请先双击「启动.bat」，看到“现场服务已启动”后再运行本脚本。'
  Write-Host ''
  exit 1
}

# 2. cloudflared.exe（首次自动下载，约 40 MB）
$tools = Join-Path $root 'tools'
$exe = Join-Path $tools 'cloudflared.exe'
if (-not (Test-Path $exe)) {
  New-Item -ItemType Directory -Force -Path $tools | Out-Null
  Write-Host '[准备] 首次运行，正在下载 cloudflared.exe（需要联网）...'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $url = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
  try {
    Invoke-WebRequest -Uri $url -OutFile $exe -UseBasicParsing
  } catch {
    Write-Host ('[错误] cloudflared 下载失败：' + $_.Exception.Message) -ForegroundColor Red
    Write-Host '        可手动下载后放到 tools\cloudflared.exe：'
    Write-Host "        $url"
    exit 1
  }
  Write-Host '[准备] 下载完成。'
}

# 3. 启动快速隧道
$dataDir = Join-Path $root 'data'
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$outLog = Join-Path $dataDir 'tunnel.out.log'
$errLog = Join-Path $dataDir 'tunnel.err.log'
Remove-Item $outLog, $errLog -Force -ErrorAction SilentlyContinue

Write-Host '[启动] 正在建立 Cloudflare 隧道...'
$proc = Start-Process -FilePath $exe `
  -ArgumentList @('tunnel', '--url', "http://localhost:$port", '--no-autoupdate', '--loglevel', 'info') `
  -NoNewWindow -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog

$publicUrl = $null
for ($i = 0; $i -lt 80; $i++) {
  Start-Sleep -Milliseconds 500
  if ($proc.HasExited) { break }
  foreach ($file in @($errLog, $outLog)) {
    if (Test-Path $file) {
      $text = Get-Content $file -Raw -ErrorAction SilentlyContinue
      if ($text -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
        $publicUrl = $Matches[0]
        break
      }
    }
  }
  if ($publicUrl) { break }
}

if (-not $publicUrl) {
  Write-Host '[错误] 未能获取公网地址。最后 20 行日志：' -ForegroundColor Red
  foreach ($file in @($errLog, $outLog)) {
    if (Test-Path $file) { Get-Content $file -Tail 20 | ForEach-Object { Write-Host ('  ' + $_) } }
  }
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  Write-Host '        常见原因：网络被限制、公司防火墙拦截、GitHub 下载不完整。'
  exit 1
}

# 4. 写入公网地址，桌卡与后台链接自动切换
Set-Content -Path (Join-Path $dataDir 'public-base.txt') -Value $publicUrl -Encoding ASCII

Write-Host ''
Write-Host '  公网地址已生效（桌卡二维码、员工入口、银行家入口都会使用它）' -ForegroundColor Green
Write-Host "  大屏        $publicUrl/"
Write-Host "  员工投票    $publicUrl/join?table=1"
Write-Host "  银行家      $publicUrl/banker"
Write-Host "  后台        $publicUrl/admin"
Write-Host "  桌卡        $publicUrl/cards"
Write-Host ''
Write-Host '  提示：保持本窗口开启；关闭窗口即停止公网访问，二维码自动回退到局域网地址。'
Write-Host '        临时地址每次启动都会变化，请重新打印桌卡。'
Write-Host ''

Start-Process "$publicUrl/cards"

try {
  Wait-Process -Id $proc.Id
} finally {
  Remove-Item (Join-Path $dataDir 'public-base.txt') -Force -ErrorAction SilentlyContinue
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  Write-Host ''
  Write-Host '公网隧道已关闭，已恢复局域网二维码。'
}
