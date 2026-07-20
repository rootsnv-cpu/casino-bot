#!/bin/bash
# 점검 위장 모드 즉시 OFF (비상 해제용)
cd /opt/casino-bot
sqlite3 data/casino.db "INSERT INTO bot_settings (key,value) VALUES ('maintenance_until','0') ON CONFLICT(key) DO UPDATE SET value=excluded.value;"
echo "MAINT_OFF (점검 해제됨)"
