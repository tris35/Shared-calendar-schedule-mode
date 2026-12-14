#!/bin/bash
# 每天马来西亚时间早上 4 点（UTC 20:00）备份资料库，保留 KEEP_DAYS 天
# 照片本来就是 data/photos 里的普通文件，跟 data/backups 一起复制走就是完整备份
set -u
backup() {
  f="/backups/db-$(date -u +%Y%m%d-%H%M).dump"
  if pg_dump -Fc -f "$f.tmp" && mv "$f.tmp" "$f"; then
    echo "[备份] 完成 $f ($(du -h "$f" | cut -f1))"
    find /backups -name 'db-*.dump' -mtime +"${KEEP_DAYS:-30}" -delete
  else
    echo "[备份] 失败" >&2; rm -f "$f.tmp"
  fi
}
[ -z "$(ls /backups/db-*.dump 2>/dev/null)" ] && sleep 30 && backup   # 第一次启动先备份一次
while true; do
  now=$(date -u +%s); next=$(date -u -d 'today 20:00' +%s)
  [ "$next" -le "$now" ] && next=$(date -u -d 'tomorrow 20:00' +%s)
  sleep $((next - now)); backup
done
