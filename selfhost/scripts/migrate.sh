#!/bin/bash
# 从 Supabase 搬家：资料库全部复制 + 照片全部下载
# 需要（都在 Supabase 后台找得到，只在这台服务器上输入，不会存起来）：
#   1) 资料库连线字串：Project → Connect → Session pooler（postgresql://postgres.xxxx:[密码]@aws-....pooler.supabase.com:5432/postgres）
#   2) Project URL：https://xxxx.supabase.co
#   3) Secret key（或旧的 service_role key）：Project Settings → API Keys
set -euo pipefail
cd "$(dirname "$0")/.."
read -rp "1) Supabase 资料库连线字串（Session pooler，含密码）: " SRC_DB
read -rp "2) Supabase Project URL: " SRC_URL
read -rsp "3) Supabase secret key（输入时不会显示）: " SRC_KEY; echo

if [ -n "$(docker compose exec -T db psql -U calendar -d calendar -At -c "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='events'" 2>/dev/null)" ]; then
  echo "这台服务器的资料库已经有资料。要重新搬，请先执行：docker compose down && sudo rm -rf data/db"; exit 1
fi

echo "== 1/4 复制资料库 =="
docker compose up -d db
docker compose run --rm -T --no-deps --entrypoint bash -e SRC_DB="$SRC_DB" backup -c \
  'pg_dump "$SRC_DB" -n public --no-owner --no-acl -Fc -f /backups/from-supabase.dump && echo 下载完成'
# 「schema public 已经存在」这类提示不影响，下一步会核对数量
docker compose run --rm -T --entrypoint bash backup -c \
  'pg_restore --no-owner --no-acl -d calendar /backups/from-supabase.dump 2>&1 | grep -v "already exists" || true'

echo "== 2/4 核对每个表格的数量 =="
tables=$(docker compose exec -T db psql -U calendar -d calendar -At -c "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'selfhost_migrations' ORDER BY 1")
bad=0
for t in $tables; do
  a=$(docker compose run --rm -T --no-deps --entrypoint bash -e SRC_DB="$SRC_DB" -e T="$t" backup -c 'psql "$SRC_DB" -At -c "SELECT count(*) FROM public.\"$T\""')
  b=$(docker compose exec -T db psql -U calendar -d calendar -At -c "SELECT count(*) FROM public.\"$t\"")
  if [ "$a" = "$b" ]; then printf '  ✅ %-28s %s\n' "$t" "$b"; else printf '  ❌ %-28s Supabase %s / 这里 %s\n' "$t" "$a" "$b"; bad=1; fi
done
[ $bad = 0 ] || { echo "数量不一样，先不要切换。把上面的画面截图给 Claude。"; exit 1; }
scripts/apply-migrations.sh --mark-all

echo "== 3/4 下载照片 =="
docker compose build -q api
docker compose run --rm -T --no-deps -e SRC_URL="$SRC_URL" -e SRC_KEY="$SRC_KEY" api \
  deno run --allow-net --allow-env --allow-read --allow-write=/data --config supabase/functions/api/deno.json selfhost/scripts/migrate-photos.ts

echo "== 4/4 启动 =="
docker compose up -d
echo
echo "搬家完成 🎉  后端网址：https://$(grep ^DOMAIN= .env | cut -d= -f2)"
echo "下一步：告诉 Claude「搬好了」，它会把 App 切换到新的后端，并关掉 Supabase 的排程。"
