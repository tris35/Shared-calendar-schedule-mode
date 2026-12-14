#!/bin/bash
# 执行 supabase/migrations 里还没执行过的 SQL（Supabase 专用的两个跳过）
# 用法：scripts/apply-migrations.sh          执行新的
#       scripts/apply-migrations.sh --mark-all 全部记成「已执行」（从 Supabase 搬过来时用，资料库本来就是最新的）
set -euo pipefail
cd "$(dirname "$0")/.."
psql() { docker compose exec -T db psql -U calendar -d calendar -v ON_ERROR_STOP=1 -q "$@"; }
psql < init/00-compat.sql
done_list=$(psql -At -c "SELECT name FROM public.selfhost_migrations")
for f in ../supabase/migrations/*.sql; do
  name=$(basename "$f")
  case "$name" in *_supabase.sql|*_keep_warm.sql) continue;; esac
  grep -qxF "$name" <<<"$done_list" && continue
  if [ "${1:-}" != "--mark-all" ]; then
    echo "[资料库] 执行 $name"
    psql -1 < "$f"
  fi
  psql -c "INSERT INTO public.selfhost_migrations (name) VALUES ('$name') ON CONFLICT DO NOTHING"
done
echo "[资料库] 完成"
