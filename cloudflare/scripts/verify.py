# 每一个表、每一行、每一个栏位：Supabase 原本的 vs Cloudflare D1
# 用法：在放表格 JSON 的资料夹里（tables/）执行 python3 verify.py
import json, re, datetime
exec(open(__file__.replace("verify.py", "import_d1.py")).read().replace("main(sys.argv[1])", ""))
SKIP = {"saved_backups": "旧的每周备份太大，不搬（Cloudflare 会自己做新的）", "google_links": "依照你的要求不连 Google", "google_calendars": "依照你的要求不连 Google"}
def norm_src(v):
    if v is None: return None
    if isinstance(v, bool): return int(v)
    if isinstance(v, (list, dict)): return json.dumps(v, sort_keys=True, ensure_ascii=False)
    if isinstance(v, str):
        if v.startswith("\\x") and re.fullmatch(r"\\x[0-9a-fA-F]*", v): return v[2:].lower()
        if TS.match(v):
            d = datetime.datetime.fromisoformat(v.replace("Z", "+00:00")).astimezone(datetime.timezone.utc)
            return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}Z"
    if isinstance(v, float) and v.is_integer(): return int(v)
    return v
def norm_d1(v, src):
    if v is None: return None
    if isinstance(src, (list, dict)) and isinstance(v, str): return json.dumps(json.loads(v), sort_keys=True, ensure_ascii=False)
    if isinstance(v, list): return bytes(v).hex()
    if isinstance(v, float) and v.is_integer(): return int(v)
    return v
total_rows = total_cells = 0; problems = []
for t in ORDER:
    src = json.load(open(f"tables/{t}.json"))
    if t in SKIP: print(f"{t:18} 跳过：{SKIP[t]}"); continue
    if not src: print(f"{t:18} 0 行（两边都空）"); continue
    pk = list(src[0].keys())[0]
    d1 = []
    off = 0
    while True:
        part = run(f'SELECT * FROM "{t}" ORDER BY 1 LIMIT 500 OFFSET {off}')[0]["results"]
        d1 += part; off += 500
        if len(part) < 500: break
    key = lambda r: tuple(str(r[c]) for c in list(src[0].keys())[:3] if t in ("calendar_members","dash_rates","event_google","google_twins","sync_audit","google_calendars")) or (str(r[pk]),)
    dmap = {key(r): r for r in d1}
    cells = 0; bad = 0
    for r in src:
        k = key(r); other = dmap.get(k)
        if other is None: problems.append(f"{t} 少了一行 {k}"); bad += 1; continue
        for c, v in r.items():
            cells += 1
            a, b = norm_src(v), norm_d1(other.get(c), v)
            if a != b and not (isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) < 1e-9):
                bad += 1
                if len(problems) < 30: problems.append(f"{t} {k} {c}: " + ("（内容含密钥，不显示）" if t == "kv" else f"原本={str(a)[:60]} 新={str(b)[:60]}"))
    extra = len(d1) - len(src)
    total_rows += len(src); total_cells += cells
    print(f"{t:18} {len(src):5} 行 {cells:6} 格  {'✅ 全部一样' if not bad and not extra else f'❌ {bad} 处不同，多 {extra} 行'}")
print(f"\n合计 {total_rows} 行、{total_cells} 格")
print("\n".join(problems) if problems else "没有任何不同")
