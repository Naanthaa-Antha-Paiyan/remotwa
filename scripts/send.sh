#!/bin/zsh
# Send one command character to the ESP32 IR sender (firmware/phase3_ir_send).
# Usage: scripts/send.sh <key> [count]
#   Fan:   f = On/Off   1..5 = speed 1..5   b = boost
#   Light: l = On/Off   t = temperature change   u = brightness up   d = brightness down
PORT=$(ls /dev/cu.usbmodem* 2>/dev/null | head -1)
[ -z "$PORT" ] && { echo "Board not found on USB"; exit 1; }
KEY="$1"; COUNT="${2:-1}"
[ -z "$KEY" ] && { sed -n '2,6p' "$0"; exit 1; }
stty -f "$PORT" 115200 raw -echo
for i in $(seq 1 $COUNT); do printf "%s" "$KEY" > "$PORT"; sleep 1; done
echo "sent '$KEY' x$COUNT via $PORT"
