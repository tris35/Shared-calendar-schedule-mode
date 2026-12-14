#!/bin/bash
# 更新：从 GitHub 拿最新版 → 执行新的资料库变更 → 重建后端
# install.sh 会设定每天早上 5 点（马来西亚时间）自动执行；也可以手动执行
set -euo pipefail
cd "$(dirname "$0")/.."
before=$(git rev-parse HEAD)
git pull --ff-only -q
after=$(git rev-parse HEAD)
if [ "$before" = "$after" ] && [ "${1:-}" != "--force" ]; then echo "[更新] 已经是最新版"; exit 0; fi
echo "[更新] $before → $after"
docker compose pull -q db caddy backup
scripts/apply-migrations.sh
docker compose up -d --build --remove-orphans
docker image prune -f >/dev/null
echo "[更新] 完成"
