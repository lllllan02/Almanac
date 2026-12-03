#!/usr/bin/env bash
# 启动日志查看器：./web/start.sh [端口] [--dir 日志目录]
# 默认 http://127.0.0.1:8777，读本仓库；日志在别处时用 --dir 或 LOG_ROOT 指定。
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${PORT:-8777}"
if [[ "${1:-}" =~ ^[0-9]+$ ]]; then
  PORT="$1"
  shift
fi
export PORT
exec node web/server/main.ts "$@"
