#!/bin/bash
# 卜卜洗澡啦！本地启动脚本（macOS 可双击）
cd "$(dirname "$0")" || exit 1
PORT=8000
URL="http://localhost:$PORT/"

if curl -s -o /dev/null --max-time 1 "$URL"; then
  echo "游戏已经在运行：$URL"
  open "$URL" 2>/dev/null || true
  exit 0
fi

echo "正在启动卜卜洗澡啦：$URL"
python3 -m http.server "$PORT" &
SERVER_PID=$!
sleep 1
open "$URL" 2>/dev/null || true
echo "按 Control+C 可停止本地服务器。"
wait "$SERVER_PID"
