#!/bin/bash
# 점검 위장 모드 ON — 지금부터 30분 (자동 해제)
cd /opt/casino-bot
UNTIL=$(( $(date +%s) + 1800 ))
sqlite3 data/casino.db "INSERT INTO bot_settings (key,value) VALUES ('maintenance_until','$UNTIL') ON CONFLICT(key) DO UPDATE SET value=excluded.value;"
echo "MAINT_ON  until=$UNTIL  ($(TZ=Asia/Seoul date -d @$UNTIL '+%Y-%m-%d %H:%M:%S') KST 까지, 30분)"
