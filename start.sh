#!/usr/bin/env bash
# 启动 Almanac：./start.sh [端口] [--dir 日志目录]
# 默认 http://127.0.0.1:8777；内容目录默认用同级的 content/，也可用 --dir / LOG_ROOT 指定。
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-8777}"
if [[ "${1:-}" =~ ^[0-9]+$ ]]; then
  PORT="$1"
  shift
fi
if [[ -z "${LOG_ROOT:-}" && -f "../content/log.config.yaml" ]]; then
  LOG_ROOT="$(cd ../content && pwd)"
fi
export PORT
export LOG_ROOT
exec node server/main.ts "$@"
