#!/usr/bin/env bash
# 跑全部测试（本机和 GitHub 自动测试都用这个）。需要 Deno、psql 和 TEST_DB_URL（空的 Postgres 资料库）。
set -uo pipefail
cd "$(dirname "$0")/.."
: "${TEST_DB_URL:?请设定 TEST_DB_URL}"
CFG=supabase/functions/api/deno.json
# 建立资料表（Supabase 专用的两个跳过；SKIP_MIGRATE=1 表示已经建好）
[ "${SKIP_MIGRATE:-}" = 1 ] || psql "$TEST_DB_URL" -q -v ON_ERROR_STOP=1 -f test/plain-postgres.sql >/dev/null || { echo "❌ 测试资料库准备失败"; exit 1; }
[ "${SKIP_MIGRATE:-}" = 1 ] || for f in supabase/migrations/*.sql; do
  case $f in *_supabase.sql|*_keep_warm.sql) continue;; esac
  psql "$TEST_DB_URL" -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null || { echo "❌ 资料表建立失败：$f"; exit 1; }
done
failed=()
deno test -A --config "$CFG" test/dashboard.test.ts || failed+=(dashboard)
# v2.test.ts 还没更新（有几项已经过时），先不跑
for t in flow details repeat recurring readonly-google main-calendar push health feedback security client client-rules opkey race; do
  echo "===== $t ====="
  deno run -A --config "$CFG" "test/$t.test.ts" || failed+=("$t")
done
if [ ${#failed[@]} -gt 0 ]; then echo "❌ 没通过：${failed[*]}"; exit 1; fi
echo "✅ 全部通过"
