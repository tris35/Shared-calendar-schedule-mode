#!/usr/bin/env bash
# 浏览器测试（帐号 / 日历隔离、离线队列、登出、注册）。要先有建好资料表的本机 TEST_DB_URL、Deno、Node 和 Playwright（PLAYWRIGHT=模组位置）
# OLD_DOCS=旧版 docs/ 的位置（例如 git archive ea618dc docs | tar x -C /tmp/old → /tmp/old/docs/）；没有就跳过旧网页的测试
set -uo pipefail
cd "$(dirname "$0")/../.."
: "${TEST_DB_URL:?请设定 TEST_DB_URL}"
deno run -A --config supabase/functions/api/deno.json test/browser/serve.ts > "${SERVE_LOG:-/dev/null}" 2>&1 & S=$!
trap 'kill $S 2>/dev/null' EXIT
for _ in $(seq 60); do curl -s -o /dev/null --noproxy '*' localhost:9300/__log && break; sleep .5; done
node test/browser/isolation.cjs "$@"
