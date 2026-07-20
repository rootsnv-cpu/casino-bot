#!/bin/bash
(crontab -l 2>/dev/null | grep -v _lottoprice_watch; echo '*/5 * * * * cd /opt/casino-bot && node _lottoprice_watch.js >> /opt/casino-bot/lotto_promo.log 2>&1') | crontab -
echo '=== crontab 등록 후 ==='
crontab -l | grep -v '^#'
