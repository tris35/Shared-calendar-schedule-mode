# Supabase 表格 JSON → Cloudflare D1（用 Cloudflare API，钥匙由代理加上）
# 用法：python3 import_d1.py <放表格 JSON 的资料夹> [--wipe]（--wipe 会先清空 Cloudflare 资料库）
import json, re, sys, os, urllib.request, datetime
A = "b0cc9d0633680eb5690525f6e6d07ee5"; DBID = "b53664e3-2cbf-4a2e-99c8-a9af6569ff56"
URL = f"https://api.cloudflare.com/client/v4/accounts/{A}/d1/database/{DBID}/query"
ORDER = ["users", "calendars", "calendar_members", "calendar_invites", "members", "event_series", "events", "photos", "comments", "event_log",
         "event_files", "notifications", "activity", "admin_requests", "dash_manual", "dash_rates", "google_links", "google_calendars",
         "event_google", "google_twins", "sync_audit", "kv", "photo_backups", "saved_backups", "user_avatars"]
TS = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}:\d{2}|Z)$")

def run(sql):
    req = urllib.request.Request(URL, data=json.dumps({"sql": sql}).encode(), method="POST",
                                 headers={"Authorization": "Bearer dummy", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r: d = json.load(r)
    except urllib.error.HTTPError as e:
        d = json.load(e)
    if not d.get("success"): raise SystemExit(f"D1 错误: {d.get('errors')} :: {sql[:200]}")
    return d["result"]

def lit(v):
    if v is None: return "NULL"
    if isinstance(v, bool): return "1" if v else "0"
    if isinstance(v, (int, float)): return repr(v)
    if isinstance(v, (list, dict)): v = json.dumps(v, ensure_ascii=False)
    elif isinstance(v, str):
        if v.startswith("\\x") and re.fullmatch(r"\\x[0-9a-fA-F]*", v): return f"X'{v[2:]}'"
        if TS.match(v):
            d = datetime.datetime.fromisoformat(v.replace("Z", "+00:00")).astimezone(datetime.timezone.utc)
            v = d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}Z"
    return "'" + str(v).replace("'", "''") + "'"

def main(folder):
    if "--wipe" in sys.argv:
        for t in reversed(ORDER): run(f'DELETE FROM "{t}"')
        run("DELETE FROM sqlite_sequence")
        print("已清空测试资料")
    for t in ORDER:
        rows = json.load(open(os.path.join(folder, f"{t}.json")))
        if not rows: print(f"{t}: 0"); continue
        cols = list(rows[0].keys())
        # kv：网站可能已经自己建了设定 → 用原本的盖过去
        head = f'INSERT {"OR REPLACE " if t == "kv" else ""}INTO "{t}" (' + ", ".join(f'"{c}"' for c in cols) + ") VALUES "
        batch, size, done = [], 0, 0
        for r in rows:
            v = "(" + ", ".join(lit(r.get(c)) for c in cols) + ")"
            if batch and size + len(v.encode()) > 85_000:
                run(head + ", ".join(batch)); done += len(batch); batch, size = [], 0
            batch.append(v); size += len(v.encode())
        if batch: run(head + ", ".join(batch)); done += len(batch)
        n = run(f'SELECT COUNT(*) AS n FROM "{t}"')[0]["results"][0]["n"]
        print(f"{t}: 上传 {done}，D1 里 {n}", "✅" if n == len(rows) else "❌")

main(sys.argv[1])
