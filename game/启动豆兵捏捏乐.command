#!/bin/bash
cd "$(dirname "$0")"
PORT=8765
echo "正在启动豆兵捏捏乐本地服务: http://127.0.0.1:${PORT}"
(sleep 1 && open "http://127.0.0.1:${PORT}") &
python3 -m http.server ${PORT} --bind 0.0.0.0
