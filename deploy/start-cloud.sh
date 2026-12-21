#!/usr/bin/env bash
# 云服务器启动脚本（Linux）。需先安装 Node.js 18+ 并解压部署包。
# 用法：
#   PUBLIC_BASE_URL=https://game.example.com ./deploy/start-cloud.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${PUBLIC_BASE_URL:-}" ]; then
  echo "[错误] 请设置 PUBLIC_BASE_URL，例如：PUBLIC_BASE_URL=https://game.example.com ./deploy/start-cloud.sh"
  exit 1
fi
export PUBLIC_BASE_URL="${PUBLIC_BASE_URL%/}"
export PORT="${PORT:-8787}"

if [ ! -f dist/index.html ]; then
  echo "[错误] 缺少 dist/index.html。请在开发机执行 npm run build 后一并上传，或在本机安装完整依赖后执行 npm run build。"
  exit 1
fi

if [ ! -d node_modules/ws ] || [ ! -d node_modules/qrcode ]; then
  echo "[准备] 安装运行依赖..."
  npm install --omit=dev --no-audit --no-fund
fi

echo "[启动] $PUBLIC_BASE_URL -> 127.0.0.1:$PORT"
exec node server/index.mjs
