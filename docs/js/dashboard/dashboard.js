/* =====================================================================
   DATA — 导入 app 时，用 TheLegendDashboard.setData({events, rates}) 替换。
   events: [{date:"2026-11-03", brand:"Legends"|"WM"|"", person:"J", type:"Non-All Soft"|"All Soft"|"上门了解"|"VC了解"}]
   rates:  {"Legends|photo": [{from:"2026-10-01", list:1400, custom:null}, {from:"2026-10-15", list:1800, custom:null}], ...}   cat = photo | sales
           (每条记录 = 从 from 那天起生效的费率；旧格式 {"2026-11|Legends|photo": {...}} 也可以，会当成那个月 1 号起生效)
   ===================================================================== */
const SAMPLE = { sample: false, events: [], rates: {} };

(() => {
  const DATA_START = '2026-10'; // 数据从 2026 年 10 月开始，之前的活动不计算
  const RATE_LIST = { photo: [1000, 1400, 1800, 2200, 2500], sales: [2000, 2500, 3000, 3500] };
  const BRANDS = ['Legends', 'WM'];
  const PHOTO = ['Non-All Soft', 'All Soft'], SALES = ['上门了解', 'VC了解'];
  const STORE = 'tlw-dashboard-rate-history-v2';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = (v) => Math.round(v * 100) / 100;
  const money = (v) => (v == null ? '未设定' : v.toLocaleString('en-MY', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }));
  const int = (v) => Number(v).toLocaleString('en-MY');
  const monthLabel = (m) => (m ? `${m.slice(0, 4)}年${Number(m.slice(5, 7))}月` : '—');
  const brandName = (b) => (b === 'all' ? 'The Legend Wedding + WM' : b === 'Legends' ? 'The Legend Wedding' : b);

  let data = { events: [], rates: {}, sample: false, fixed: {} };
  // 固定数据（2026 年 10、11 月）：直接显示给的数字，不算行程；没有人能在 App 里改
  const fx = (m) => (m && data.fixed ? data.fixed[m] : null);
  const NO_PERSON = 'No Person In Charge';
  const curMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  let firstLoad = true;
  const state = { page: 'photo', brand: 'all', month: null };
  const api = (window.TheLegendDashboard = window.TheLegendDashboard || {});

  /* ---------- data ---------- */
  // rates: { "Legends|photo": [{ from: "2026-10-01", list: 1400, custom: null }, ...] } sorted by date
  function toHistory(r) {
    const out = {};
    for (const [k, v] of Object.entries(r || {})) {
      if (Array.isArray(v)) { out[k] = v.map((x) => ({ from: x.from, list: x.list ?? null, custom: x.custom ?? null })); continue; }
      const p = k.split('|');
      if (p.length === 3) (out[`${p[1]}|${p[2]}`] ||= []).push({ from: p[0].length === 7 ? p[0] + '-01' : p[0], list: v.list ?? null, custom: v.custom ?? null });
    }
    const minD = DATA_START + '-01';
    for (const k of Object.keys(out)) {
      const h = out[k].sort((x, y) => x.from.localeCompare(y.from));
      const before = h.filter((r) => r.from <= minD), after = h.filter((r) => r.from > minD);
      if (before.length) after.unshift({ ...before[before.length - 1], from: minD });
      const kept = [];
      for (const r of after) { if (kept.length && recRate(kept[kept.length - 1]) === recRate(r)) continue; kept.push(r); }
      out[k] = kept;
    }
    return out;
  }
  function persist() { if (data.sample) { try { localStorage.setItem(STORE, JSON.stringify(data.rates)); } catch {} } }
  api.setData = (d) => {
    data = { events: (d.events || []).map((e) => ({ ...e, person: e.person || NO_PERSON, excluded: !!e.excluded, month: String(e.date || '').slice(0, 7) })).filter((e) => e.month >= DATA_START), rates: toHistory(d.rates), sample: !!d.sample, fixed: d.fixed || {} };
    if (d.sample) {
      // demo of a mid-month change: Legends photo rate becomes 1,800 from 15 Oct 2026
      const h = hist('Legends', 'photo');
      if (!h.some((r) => r.from === '2026-10-15')) { h.push({ from: '2026-10-15', list: 1800, custom: null }, { from: '2026-11-01', list: 1400, custom: null }); h.sort((x, y) => x.from.localeCompare(y.from)); }
      try { const saved = JSON.parse(localStorage.getItem(STORE) || 'null'); if (saved) data.rates = saved; } catch {}
    }
    const ms = months();
    // 打开时默认是这个月（用这台装置的日期）
    if (firstLoad || !periodOptions().includes(state.month)) state.month = ms.includes(curMonth()) ? curMonth() : ms[ms.length - 1] || null;
    firstLoad = false;
    render();
    if (!$('evm').hidden) drawEvList();
  };
  api.getRates = () => JSON.parse(JSON.stringify(data.rates));
  const months = () => [...new Set([...data.events.map((e) => e.month), ...Object.keys(data.fixed || {}), curMonth()].filter((m) => /^\d{4}-\d{2}$/.test(m) && m >= DATA_START))].sort();
  const years = () => [...new Set(months().map((m) => m.slice(0, 4)))].sort();
  const periodOptions = () => [...months(), ...years().map((y) => 'Y' + y)];
  const isYear = () => String(state.month || '').startsWith('Y');
  const periodMonths = () => (isYear() ? months().filter((m) => m.startsWith(state.month.slice(1) + '-')) : state.month ? [state.month] : []);
  const periodLabel = () => (isYear() ? `${state.month.slice(1)}` : monthLabel(state.month));
  const brandsNow = () => (state.brand === 'all' ? BRANDS : [state.brand]);
  const hist = (b, cat) => (data.rates[`${b}|${cat}`] ||= []);
  const recRate = (r) => { const c = Number(r.custom), l = Number(r.list); return c > 0 ? c : l > 0 ? l : null; };
  const fmtDate = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`; };
  // the rate in force on a given day (the latest record whose start date is on or before that day)
  function rateAt(date, b, cat) { let v = null; for (const r of hist(b, cat)) { if (r.from <= date) v = recRate(r); else break; } return v; }
  // every rate that applies at some point in a month, in order
  function ratesInMonth(m, b, cat) {
    if (!m || String(m).startsWith('Y')) return [];
    const start = m + '-01', end = monthEnd(m), out = [];
    let cur = null;
    for (const r of hist(b, cat)) if (r.from <= start) cur = { from: r.from, rate: recRate(r) };
    if (cur && cur.rate != null) out.push(cur);
    for (const r of hist(b, cat)) if (r.from > start && r.from <= end && recRate(r) != null) out.push({ from: r.from, rate: recRate(r) });
    return out;
  }
  // ---------- 和网站的后台连线 ----------
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } } };
  const params = new URLSearchParams(location.search), inEn = (params.get('lang') || store.get('lang')) === 'en';
  // 登录身份：在网站里由主画面给（只收同一个网站、而且真的是上层视窗送来的）；单独打开时自己建立。
  // 打开后就固定，不会跟着别的分页换帐号（换了 → 停下来，清掉画面）
  const SESSION = { uid: null, token: '', cal: null, frozen: false };
  const uidOf = (tok) => { try { const p = String(tok).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'); const u = JSON.parse(atob(p + '==='.slice((p.length + 3) % 4))).u; return Number.isInteger(u) ? u : null; } catch { return null; } };
  const inApp = window.parent !== window;
  const toApp = (m) => { try { if (inApp) window.parent.postMessage(m, location.origin); } catch {} };
  const session = new Promise((ok, bad) => {
    if (!inApp) { const tok = store.get('token'); Object.assign(SESSION, { token: tok || '', uid: uidOf(tok), cal: store.get('cal') }); return ok(); }
    window.addEventListener('message', (e) => {
      if (SESSION.token || e.origin !== location.origin || e.source !== window.parent || e.data?.type !== 'dash-session') return;
      const { uid, token, cal } = e.data;
      if (!uid || uidOf(token) !== uid) return;
      Object.assign(SESSION, { uid, token, cal: cal ? String(cal) : null }); ok();
    });
    toApp({ type: 'dash-hello' });
    setTimeout(() => bad(new Error(inEn ? 'Please close and reopen the app.' : '请关掉 App 再打开')), 8000); // 主画面还是旧版
  });
  session.catch(() => {});
  function freeze() { if (SESSION.frozen) return; SESSION.frozen = true; data = { events: [], rates: {}, sample: false, fixed: {} }; document.body.textContent = ''; }
  function alive() {
    const cur = store.get('token');
    if (SESSION.uid && cur && cur !== SESSION.token && uidOf(cur) !== SESSION.uid) freeze();
    if (SESSION.frozen) throw new Error('frozen');
  }
  window.addEventListener('storage', (e) => { if (e.key === 'token' || e.key === null) { try { alive(); } catch {} } });
  // 离线查看：跟网站共用同一个资料快取（同一个帐号、同一个日历），离线时通知网站显示「离线中」
  const DATA_CACHE = 'tlw-data-v2:u';
  const cacheKey = (path) => `${location.origin}/__data/${SESSION.cal || '-'}${path}`;
  const NEVER = new Promise(() => {}); // 停下来之后，旧的回应不再交给画面
  async function server(path, opts = {}) {
    try { const out = await serverRaw(path, opts); return SESSION.frozen ? NEVER : out; } catch (e) { if (SESSION.frozen) return NEVER; throw e; }
  }
  async function serverRaw(path, opts) {
    await session;
    try {
      const out = await send(path, opts);
      if ((!opts.method || opts.method === 'GET') && SESSION.uid && !SESSION.frozen) { try { const c = await caches.open(DATA_CACHE + SESSION.uid); if (!SESSION.frozen) await c.put(cacheKey(path), new Response(JSON.stringify({ at: Date.now(), data: out }), { headers: { 'Content-Type': 'application/json' } })); } catch {} }
      return out;
    } catch (e) {
      if (!(e instanceof TypeError) || SESSION.frozen) throw e;
      let c = null; try { const r = await (await caches.open(DATA_CACHE + SESSION.uid)).match(cacheKey(path)); c = r ? await r.json() : null; } catch {}
      toApp({ type: 'offline', at: c?.at || Date.now() });
      if (c && (!opts.method || opts.method === 'GET')) return c.data;
      throw new Error(inEn ? 'You are offline.' : '离线中');
    }
  }
  /** 送到伺服器：这一页只有这里可以呼叫 API */
  async function send(path, opts = {}) {
    alive();
    const method = opts.method || 'GET', headers = { 'x-client': '2', 'x-lang': params.get('lang') || store.get('lang') || 'zh',
      ...(SESSION.uid ? { 'x-op-user': String(SESSION.uid) } : {}), ...(SESSION.token ? { Authorization: `Bearer ${SESSION.token}` } : {}), ...(SESSION.cal ? { 'x-cal': SESSION.cal } : {}), ...(method !== 'GET' ? { 'x-cal-strict': '1' } : {}) };
    if (opts.body) headers['Content-Type'] = 'application/json';
    const res = await fetch((window.APP_CONFIG?.apiBase || '') + path, { method, headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const out = await res.json().catch(() => ({}));
    if (res.status === 409 && out.code === 'op_user') freeze();
    if (res.status === 401) toApp({ type: 'dash-401' }); // 主画面会确认登录；单独打开时显示错误
    if ([502, 503, 504, 546].includes(res.status)) throw new TypeError(`Error ${res.status}`);
    if (!res.ok) throw new Error(out.error || `Error ${res.status}`);
    return out;
  }
  let isAdmin = false;
  const meta = { templates: [], people: [], canEdit: false }; // 批量设定用
  function showLoadError(msg) {
    document.querySelectorAll('[data-untagged]').forEach((n) => { n.hidden = false; n.innerHTML = ''; n.textContent = msg; });
  }
  async function loadData() {
    try {
      const d = await server('/api/dashboard');
      isAdmin = !!d.admin;
      meta.templates = d.templates || []; meta.people = d.people || []; meta.canEdit = !!d.canEdit;
      document.querySelectorAll('#nav-rates').forEach((x) => { x.hidden = true; }); // Rate 改在 Analysis 的 Rate 卡里
      document.querySelectorAll('.nav-label-2').forEach((x) => { x.hidden = !isAdmin; });
      document.querySelectorAll('[data-rate-card]').forEach((c) => {
        if (isAdmin) { c.dataset.rateOpen = c.dataset.rateCard; c.tabIndex = 0; c.setAttribute('role', 'button'); c.setAttribute('aria-label', 'Rate In Use · 改 Rate'); }
        else { delete c.dataset.rateOpen; c.removeAttribute('tabindex'); c.removeAttribute('role'); c.removeAttribute('aria-label'); }
      });
      if (!isAdmin) { for (let i = TOUR.length - 1; i >= 0; i--) if (TOUR[i].page === 'rates' || TOUR[i].admin) TOUR.splice(i, 1); if (state.page === 'rates') state.page = 'photo'; }
      api.setData({ events: d.events || [], rates: d.rates || {}, fixed: d.fixed || {}, sample: false });
    } catch (e) { showLoadError('Dashboard 读取失败：' + e.message); }
    toApp('dash-ready');
  }
  api.reload = () => loadData().then(() => enter());
  async function saveRate(b, cat, from, list, custom) {
    try { const r = await server('/api/dashboard/rates', { method: 'PUT', body: { brand: b, cat, from, list, custom } }); data.rates = toHistory(r.rates); sfx.success(); if (!$('rtm').hidden) closeRateDlg(); render(); }
    catch (e) { sfx.blip(); alertCard(b, cat, e.message); }
  }
  async function deleteRate(b, cat, from) {
    try { const r = await server(`/api/dashboard/rates?brand=${encodeURIComponent(b)}&cat=${cat}&from=${from}`, { method: 'DELETE' }); data.rates = toHistory(r.rates); sfx.remove(); render(); }
    catch (e) { sfx.blip(); alertCard(b, cat, e.message); }
  }
  function alertCard(b, cat, msg) {
    const card = document.querySelector(`.rate-card[data-key="${b}|${cat}"]`);
    const m = card && card.querySelector('.rf-msg');
    if (m) { m.hidden = false; m.textContent = msg; } else showLoadError(msg);
  }

  /* ---------- calculations ---------- */
  // ms = months in the chosen period (one month, or every month of a year). Each event uses its own month's rate.
  function periodCalc(cat, ms) {
    const types = cat === 'photo' ? PHOTO : SALES;
    const set = new Set(ms), strict = ms.length === 1;
    const people = {}, byBrand = {};
    BRANDS.forEach((b) => { byBrand[b] = { a: 0, b: 0, amt: 0, rates: new Set(), counts: new Map(), missing: false }; });
    for (const e of data.events) {
      if (e.excluded || !set.has(e.month) || !brandsNow().includes(e.brand) || !types.includes(e.type)) continue;
      const p = (people[e.person] ??= { person: e.person, a: 0, b: 0, amount: 0 });
      const first = e.type === types[0], bb = byBrand[e.brand];
      first ? (p.a++, bb.a++) : (p.b++, bb.b++);
      if (cat === 'photo' && !first) continue;
      const rt = rateAt(e.date, e.brand, cat);
      if (rt == null) { bb.missing = true; if (strict) p.amount = null; continue; }
      bb.amt = r2(bb.amt + rt); bb.rates.add(rt); bb.counts.set(rt, (bb.counts.get(rt) || 0) + 1);
      p.rates ??= new Map(); p.rates.set(rt, (p.rates.get(rt) || 0) + 1);
      if (p.amount != null) p.amount = r2(p.amount + rt);
    }
    // 固定数据的月份：直接加上给的金额（每个人的金额、品牌总数）
    let fixedAmt = null;
    for (const m of ms) {
      const f = fx(m) && fx(m)[cat];
      if (!f) continue;
      fixedAmt ??= 0;
      if (cat === 'photo') {
        for (const b of brandsNow()) { const v = Number(f.brand?.[b]) || 0; byBrand[b].amt = r2(byBrand[b].amt + v); fixedAmt = r2(fixedAmt + v); }
        for (const x of f.people || []) {
          if (x.brand ? x.brand !== state.brand : state.brand !== 'all') continue;
          const p = (people[x.person] ??= { person: x.person, a: 0, b: 0, amount: 0 });
          p.fixed = true; if (p.amount != null) p.amount = r2(p.amount + (Number(x.amount) || 0));
        }
      } else {
        for (const x of f.people || []) {
          const bs = brandsNow().filter((b) => x[b] != null);
          if (!bs.length) continue;
          const p = (people[x.person] ??= { person: x.person, a: 0, b: 0, amount: 0 });
          p.fixed = true;
          for (const b of bs) { const v = Number(x[b]) || 0; byBrand[b].amt = r2(byBrand[b].amt + v); fixedAmt = r2(fixedAmt + v); if (p.amount != null) p.amount = r2(p.amount + v); }
        }
      }
    }
    const per = Object.fromEntries(brandsNow().map((b) => {
      const bb = byBrand[b], n = cat === 'photo' ? bb.a : bb.a + bb.b;
      const rate = bb.rates.size === 1 && !bb.missing ? [...bb.rates][0] : null;
      return [b, { n, rate, counts: bb.counts, mixed: bb.rates.size > 1, amount: strict && bb.missing ? null : bb.amt, missing: bb.missing }];
    }));
    const vals = Object.values(per);
    const amount = vals.some((v) => v.amount == null) ? null : r2(vals.reduce((s, v) => s + v.amount, 0));
    const a = brandsNow().reduce((s, b) => s + byBrand[b].a, 0), b = brandsNow().reduce((s, k) => s + byBrand[k].b, 0);
    const missing = vals.some((v) => v.missing);
    const rows = Object.values(people).sort((x, y) => (y.amount ?? -1) - (x.amount ?? -1) || (y.a + y.b) - (x.a + x.b) || x.person.localeCompare(y.person));
    return { rows, per, a, b, amount, missing, fixedAmt };
  }

  /* ---------- drawing helpers ---------- */
  const ctx2d = document.createElement('canvas').getContext('2d');
  function textW(s, weight = 600) { ctx2d.font = `${weight} 13px Inter, "Noto Sans SC", sans-serif`; return ctx2d.measureText(s).width; }
  function hbars(el, rows, colors) {
    if (!rows.length) { el.innerHTML = '<p class="empty">这个月份没有活动。</p>'; return; }
    const W = Math.max(260, el.clientWidth || 360), rowH = 36;
    const nameW = Math.max(...rows.map((r) => textW(r.person))) + 14;
    const amtW = Math.max(...rows.map((r) => textW('RM ' + money(r.amount), 700))) + 14;
    const max = Math.max(1, ...rows.map((r) => r.a + r.b));
    const x0 = nameW, x1 = W - amtW, sx = (v) => (v / max) * (x1 - x0);
    const H = rows.length * rowH;
    let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="每位负责人的场次与 Total Amount">`;
    const gid = 'grad-' + (el.id || 'c');
    s += `<defs>${colors.map((c, i) => `<linearGradient id="${gid}${i}" x1="0" x2="1" y1="0" y2="0"><stop offset="0" style="stop-color:${c}"/><stop offset="1" style="stop-color:var(--bar${i}-end, ${c})"/></linearGradient>`).join('')}</defs>`;
    rows.forEach((r, i) => {
      const y = i * rowH + 6, h = rowH - 12, cy = y + h / 2;
      const wa = sx(r.a), wb = sx(r.b);
      s += `<text class="lbl" x="${x0 - 10}" y="${cy}" dy="0.35em" text-anchor="end">${esc(r.person)}</text>`;
      s += `<rect class="gx" style="animation-delay:${(i * 0.09).toFixed(2)}s" x="${x0}" y="${y}" width="${wa}" height="${h}" rx="6" fill="url(#${gid}0)"/>`;
      s += `<rect class="gx" style="animation-delay:${(i * 0.09 + 0.35).toFixed(2)}s" x="${x0 + wa}" y="${y}" width="${wb}" height="${h}" rx="6" fill="url(#${gid}1)"/>`;
      if (wa > 22) s += `<text class="in" x="${x0 + wa - 7}" y="${cy}" dy="0.35em" text-anchor="end">${r.a}</text>`;
      if (wb > 22) s += `<text class="in in2" x="${x0 + wa + wb - 7}" y="${cy}" dy="0.35em" text-anchor="end">${r.b}</text>`;
      s += `<text class="amt" x="${x0 + wa + wb + 8}" y="${cy}" dy="0.35em">RM ${esc(money(r.amount))}</text>`;
    });
    el.innerHTML = s + '</svg>';
  }
  function columns(el, rows, selected) {
    if (!rows.length) { el.innerHTML = '<p class="empty">还没有任何月份的活动。</p>'; return; }
    const W = Math.max(260, el.clientWidth || 360), H = 230, top = 28, bot = 30;
    const max = Math.max(1, ...rows.map((r) => r.sum));
    const step = W / rows.length, bw = Math.min(70, step * 0.6);
    let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="每月 Total Amount">`;
    s += `<line x1="0" x2="${W}" y1="${H - bot}" y2="${H - bot}" stroke="var(--line)"/>`;
    rows.forEach((r, i) => {
      const h = (r.sum / max) * (H - top - bot), x = i * step + (step - bw) / 2, y = H - bot - h;
      const val = r.sum >= 1000 ? (r.sum / 1000).toLocaleString('en-MY', { maximumFractionDigits: 1 }) + 'K' : money(r.sum);
      s += `<rect class="gy" style="animation-delay:${(i * 0.08).toFixed(2)}s" x="${x}" y="${y}" width="${bw}" height="${h}" rx="5" fill="${r.month === selected ? 'var(--gold)' : 'var(--line)'}"/>`;
      s += `<text class="${r.month === selected ? 'amt' : 'lbl'}" x="${x + bw / 2}" y="${y - 8}" text-anchor="middle">${r.partial ? 'Rate 未齐 ' : ''}${val}</text>`;
      s += `<text x="${x + bw / 2}" y="${H - 9}" text-anchor="middle">${rows.length > 6 ? Number(r.month.slice(5)) + '月' : monthLabel(r.month)}</text>`;
    });
    el.innerHTML = s + '</svg>';
  }
  // rate shown per person: one rate, or "按品牌/按月" when the person's events use more than one
  // one rate -> "1,400"; several (different brands or months) -> "8 × 3,500 + 3 × 2,000"
  function rateText(rates, amount) {
    if (!rates || !rates.size) return amount == null ? '未设定' : '—';
    if (rates.size === 1) return money([...rates.keys()][0]);
    return [...rates].sort((x, y) => y[0] - x[0]).map(([r, n]) => `(${int(n)} × ${money(r)})`).join(' + ');
  }
  function tableRows(tbody, tfoot, rows, totals, cat) {
    const op = (sym, v) => `<span class="op">${sym}</span>${v}`;
    const cells = (name, a, b, rate, amount, isFoot) => {
      const bill = cat === 'photo' ? a : a + b;
      const lead = cat === 'photo'
        ? `<td>${int(a + b)}</td><td class="soft">${int(b)}</td>`
        : `<td>${int(a)}</td><td>${int(b)}</td>`;
      const rateCell = rate.includes('×') ? `<span class="mix">${esc(rate)}</span>` : op('×', esc(rate));
      return `<tr><td>${name}</td>${lead}<td class="bill b-first">${int(bill)}</td><td class="bill">${rateCell}</td><td class="bill amt">${op('=', esc(money(amount)))}</td></tr>`;
    };
    tbody.innerHTML = rows.length
      ? rows.map((r) => cells(esc(r.person), r.a, r.b, rateText(r.rates, r.amount), r.amount)).join('')
      : '<tr><td colspan="6" style="text-align:left;color:var(--muted)">没有活动。</td></tr>';
    const all = new Map(); let miss = false;
    Object.values(totals.per || {}).forEach((v) => { if (v.missing) miss = true; (v.counts || new Map()).forEach((n, r) => all.set(r, (all.get(r) || 0) + n)); });
    const footRate = all.size === 1 && !miss ? money([...all.keys()][0])
      : [...all].sort((x, y) => y[0] - x[0]).map(([r, n]) => `(${int(n)} × ${money(r)})`).join(' + ') + (miss ? ' + 未设定' : '') || '未设定';
    tfoot.innerHTML = rows.length ? cells(totals.label, totals.a, totals.b, footRate, totals.amount, true) : '';
  }
  // one sales type (上门了解 or VC了解) per person, each event at its own month/brand rate
  function typeCalc(type, ms) {
    const set = new Set(ms), strict = ms.length === 1, people = {}, rates = new Map();
    let n = 0, amount = 0, missing = false;
    for (const e of data.events) {
      if (e.excluded || !set.has(e.month) || !brandsNow().includes(e.brand) || e.type !== type) continue;
      const p = (people[e.person] ??= { person: e.person, n: 0, amount: 0, rates: new Map() });
      p.n++; n++;
      const rt = rateAt(e.date, e.brand, 'sales');
      if (rt == null) { missing = true; if (strict) p.amount = null; continue; }
      p.rates.set(rt, (p.rates.get(rt) || 0) + 1); rates.set(rt, (rates.get(rt) || 0) + 1);
      if (p.amount != null) p.amount = r2(p.amount + rt);
      amount = r2(amount + rt);
    }
    const rows = Object.values(people).sort((x, y) => x.person.localeCompare(y.person));
    return { rows, n, amount: strict && missing ? null : amount, rates, missing };
  }
  function cols(el, rows, color, cls) {
    if (!rows.length) { el.innerHTML = '<p class="empty">这个期间没有活动。</p>'; return; }
    const W = Math.max(240, el.clientWidth || 360), H = 230, top = 24, bot = 30, left = 28;
    const max = Math.max(1, ...rows.map((r) => r.n)), step = Math.max(1, Math.ceil(max / 5)), yMax = Math.ceil(max / step) * step;
    const y = (v) => H - bot - (v / yMax) * (H - top - bot);
    let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="每位负责人的次数">`;
    for (let v = 0; v <= yMax; v += step) s += `<line x1="${left}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${left - 8}" y="${y(v)}" dy="0.35em" text-anchor="end">${v}</text>`;
    const band = (W - left) / rows.length, bw = Math.min(64, band * 0.6);
    rows.forEach((r, i) => {
      const x = left + i * band + (band - bw) / 2;
      s += `<rect class="gy" style="animation-delay:${(i * 0.1).toFixed(2)}s" x="${x}" y="${y(r.n)}" width="${bw}" height="${y(0) - y(r.n)}" rx="5" fill="${color}"/>`;
      s += `<text x="${x + bw / 2}" y="${y(r.n) - 8}" text-anchor="middle" class="lbl">${int(r.n)}</text>`;
      s += `<text x="${x + bw / 2}" y="${H - 9}" text-anchor="middle" class="lbl" style="font-weight:700">${esc(r.person)}</text>`;
    });
    el.innerHTML = s + '</svg>';
  }
  function rateSummary(t) {
    if (!t.rates.size) return t.n ? '未设定' : '—';
    return [...t.rates.keys()].sort((x, y) => x - y).map(money).join(' / ');
  }
  function typePanel(key, type) {
    const t = typeCalc(type, periodMonths());
    $(`s-${key}-sub`).textContent = `Events Per Person  ·  Rate ${rateSummary(t)}`;
    cols($(`s-${key}-chart`), t.rows, key === 'visit' ? 'var(--gold)' : 'var(--cyan)');
    const rcell = (rates, amount) => { const txt = rateText(rates, amount); return txt.includes('×') ? `<span class="mix">${esc(txt)}</span>` : `<span class="op">×</span>${esc(txt)}`; };
    $(`s-${key}-rows`).innerHTML = t.rows.length
      ? t.rows.map((r) => `<tr><td>${esc(r.person)}</td><td>${int(r.n)}</td><td>${rcell(r.rates, r.amount)}</td><td class="amt"><span class="op">=</span>${esc(money(r.amount))}</td></tr>`).join('')
      : '<tr><td colspan="4" style="text-align:left;color:var(--muted)">没有活动。</td></tr>';
    $(`s-${key}-total`).innerHTML = t.amount == null ? '未设定' : `<small>RM</small>${esc(money(t.amount))}`;
    const tr = rateText(t.rates, t.amount);
    $(`s-${key}-total-sub`).textContent = t.n ? (tr.includes('×') ? `${int(t.n)} Events  ·  ${tr}` : `${int(t.n)} Events  ×  ${tr}`) : '没有活动';
    $(`s-${key}-foot`).innerHTML = t.rows.length ? `<tr><td>TOTAL ${type}</td><td>${int(t.n)}</td><td>${rcell(t.rates, t.amount)}</td><td class="amt"><span class="op">=</span>${esc(money(t.amount))}</td></tr>` : '';
  }
  function donut(el, parts) {
    const total = parts.reduce((t, p) => t + p.value, 0);
    if (!total) { el.innerHTML = '<p class="empty">这个期间没有活动。</p>'; return; }
    const W = Math.max(260, el.clientWidth || 360), wide = W >= 430;
    const R = 96, rIn = 58, m = (R + rIn) / 2, sw = R - rIn, C = 2 * Math.PI * m;
    const H = wide ? 230 : 230 + 30 * parts.length, cx = wide ? Math.min(W * 0.36, W - 200) : W / 2, cy = 115;
    let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Total Events ${total}">`;
    let off = 0;
    parts.forEach((p) => {
      if (!p.value) return;
      const len = (p.value / total) * C;
      s += `<circle cx="${cx}" cy="${cy}" r="${m}" fill="none" stroke="${p.color}" stroke-width="${sw}" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 ${cx} ${cy})"/>`;
      const mid = ((off + len / 2) / C) * 2 * Math.PI - Math.PI / 2;
      if (p.value / total > 0.06) s += `<text class="${p.cls}" x="${cx + m * Math.cos(mid)}" y="${cy + m * Math.sin(mid)}" dy="0.35em" text-anchor="middle">${int(p.value)}</text>`;
      off += len;
    });
    s += `<text x="${cx}" y="${cy - 8}" text-anchor="middle" class="lbl" style="font-size:14px;font-weight:500">Total Events</text>`;
    s += `<text x="${cx}" y="${cy + 20}" text-anchor="middle" class="lbl" style="font-size:26px;font-weight:800">${int(total)}</text>`;
    parts.forEach((p, i) => {
      const lx = wide ? cx + R + 36 : W / 2 - 90, ly = wide ? cy - 18 + i * 34 : 2 * R + 40 + i * 30;
      s += `<rect x="${lx}" y="${ly - 6}" width="12" height="12" rx="3" fill="${p.color}"/>`;
      s += `<text x="${lx + 20}" y="${ly}" dy="0.35em" class="lbl">${esc(p.label)}</text>`;
      s += `<text x="${lx + 130}" y="${ly}" dy="0.35em" class="amt">${int(p.value)} · ${Math.round((p.value / total) * 100)}%</text>`;
    });
    el.innerHTML = s + '</svg>';
  }
  // ---- Rates page: one card per brand × type; edit opens a 2-field form; history is folded away ----
  const ui = { edit: null, hist: new Set(), armed: null, untagOpen: false };
  const todayStr = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const RATE_CARDS = [['Legends', 'photo'], ['WM', 'photo'], ['Legends', 'sales'], ['WM', 'sales']];
  const CAT_NAME = { photo: '选片 · Photo Selection', sales: '上门了解 + VC了解 · Sales' };
  function renderRates() {
    ['photo', 'sales'].forEach((c) => { $('dl-' + c).innerHTML = RATE_LIST[c].map((v) => `<option value="${v}">`).join(''); });
    const minDate = DATA_START + '-01', today = todayStr() < minDate ? minDate : todayStr();
    const card = ([b, cat]) => {
      const key = `${b}|${cat}`, h = hist(b, cat), now = rateAt(today, b, cat);
      const cur = [...h].reverse().find((r) => r.from <= today);
      const next = h.filter((r) => r.from > today);
      const editing = ui.edit === key, showHist = ui.hist.has(key);
      let html = `<div class="card rate-card" data-key="${key}">
        <div class="rc-head"><span class="rc-brand">${b === 'Legends' ? 'The Legend Wedding' : 'WM'}</span></div>
        <div class="rc-now">${now == null ? '未设定' : `<small>RM</small>${esc(money(now))}`}</div>
        <div class="rc-since">${cur ? `从 ${fmtDate(cur.from)} 起生效` : '还没有设定 Rate'}</div>`;
      next.forEach((r) => { html += `<div class="rc-next">${fmtDate(r.from)} 起改为 RM ${esc(money(recRate(r)))}</div>`; });
      if (editing) {
        html += `<div class="rc-form">
          <label>新 Rate (RM)<input type="number" min="0.01" step="0.01" inputmode="decimal" list="dl-${cat}" placeholder="选或输入，例如 ${RATE_LIST[cat][1]}" data-rf="rate"></label>
          <label>从哪天开始<input type="date" min="${minDate}" value="${today}" data-rf="from"></label>
          <p class="rf-msg" hidden></p>
          <div class="rc-btns"><button type="button" class="save-btn" data-save>保存</button><button type="button" class="ghost-btn" data-cancel>取消</button></div>
        </div>`;
      } else {
        html += `<div class="rc-actions"><button type="button" class="save-btn" data-edit="${key}">改 Rate</button><button type="button" class="ghost-btn" data-hist="${key}">${showHist ? '收起记录' : `查看记录 (${h.length})`}</button></div>`;
      }
      if (showHist && !editing) {
        html += `<div class="rate-hist">${[...h].reverse().map((r) => {
          const k = `${key}|${r.from}`, live = cur && r.from === cur.from;
          return `<div class="hist-row${live ? ' live' : ''}"><span class="hist-date">${fmtDate(r.from)} 起</span><b>RM ${money(recRate(r))}</b><span class="hist-tag">${live ? '目前使用' : r.from > today ? '未来' : '过去'}</span><button type="button" class="hist-del${ui.armed === k ? ' armed' : ''}" data-del="${k}">${ui.armed === k ? '确定删除？' : '删除'}</button></div>`;
        }).join('') || '<p class="empty">没有记录。</p>'}</div>`;
      }
      return html + '</div>';
    };
    const group = ([cat, title, sub], head = true) => `<div class="rate-group" data-cat="${cat}">${head ? `<div class="group-head"><h3>${title}</h3><span>${sub}</span></div>` : ''}<div class="grid2 rates-grid">${RATE_CARDS.filter((x) => x[1] === cat).map(card).join('')}</div></div>`;
    const GROUPS = [['photo', 'Photo Selection Rate', '选片 · 每场 Non-All Soft 的 Rate'], ['sales', 'Sales Analysis Rate', '上门了解 + VC了解 · 每次的 Rate']];
    $('rates-grid').innerHTML = GROUPS.map((g) => group(g)).join('');
    // Rate 卡打开的弹层：放同一个模块（只有那一类）
    if (!$('rtm').hidden) { const g = GROUPS.find((x) => x[0] === rtm.cat); $('rtm-title').textContent = g[1]; $('rtm-body').innerHTML = group(g, false); }
    const f = document.querySelector((!$('rtm').hidden ? '#rtm ' : '') + '.rc-form [data-rf="rate"]'); if (f) f.focus();
  }
  function rateKpi(cat, c) {
    const used = new Map();
    Object.values(c.per).forEach((v) => (v.counts || new Map()).forEach((n, r) => used.set(r, (used.get(r) || 0) + n)));
    if (isYear()) return used.size === 1 ? [money([...used.keys()][0]), '全年 Rate 相同'] : used.size ? ['按日期', '每个活动用当天有效的 Rate'] : ['未设定', (isAdmin ? '点这张卡设定' : '—')];
    const m = state.month, show = (rs) => (rs.length ? rs.map((x) => money(x.rate)).join(' → ') : '—');
    if (state.brand !== 'all') {
      const rs = ratesInMonth(m, state.brand, cat);
      if (!rs.length) return ['未设定', (isAdmin ? '点这张卡设定' : '—')];
      if (rs.length === 1) return [money(rs[0].rate), `${fmtDate(rs[0].from)} 起生效`];
      return [show(rs), rs.slice(1).map((x) => `${fmtDate(x.from)} 起改为 ${money(x.rate)}`).join('；')];
    }
    const l = ratesInMonth(m, 'Legends', cat), w = ratesInMonth(m, 'WM', cat);
    if (l.length === 1 && w.length === 1 && l[0].rate === w[0].rate) return [money(l[0].rate), 'Legends + WM'];
    const change = [...l.slice(1).map((x) => `Legends ${fmtDate(x.from)} 起 ${money(x.rate)}`), ...w.slice(1).map((x) => `WM ${fmtDate(x.from)} 起 ${money(x.rate)}`)];
    // 只有一个品牌设了 Rate：大字只写那个数字，小字写清楚两边（不再写成「1,400 / —」）
    if (!change.length && l.length <= 1 && w.length <= 1 && (l.length + w.length) === 1) {
      const lr = l[0]?.rate, wr = w[0]?.rate, side = (r) => (r == null ? '未设定' : 'RM ' + money(r));
      return [money(lr ?? wr), `Legends ${side(lr)} · WM ${side(wr)}`];
    }
    return [`${show(l)} / ${show(w)}`, change.length ? change.join('；') : 'Legends / WM'];
  }
  // "17 × RM 1,400" for one rate; "(Legends 17 × RM 1,400) + (WM 13 × RM 1,400)" when there are several
  const formula = (calc) => {
    const terms = [];
    Object.entries(calc.per).forEach(([b, v]) => {
      const pre = state.brand === 'all' ? b + ' ' : '';
      if (v.counts && v.counts.size > 1) [...v.counts].sort((x, y) => x[0] - y[0]).forEach(([r, n]) => terms.push(`${pre}${int(n)} × RM ${money(r)}`));
      else terms.push(`${pre}${int(v.n)} × ${v.rate == null ? (v.n ? '未设定' : '—') : 'RM ' + money(v.rate)}`);
    });
    return terms.length > 1 ? terms.map((t) => `(${t})`).join(' + ') : terms[0] || '—';
  };
  // Rate In Use：数字前面加小字 RM，后面加 per event（「未设定」「按日期」照原样）
  const rateHtml = (rv) => (/^[\d.,]+$/.test(String(rv)) ? `<small>RM</small>${esc(rv)}<span class="per">per event</span>` : esc(rv));
  const rm = (v) => (v == null ? '未设定' : `<small>RM</small>${esc(money(v))}`);

  /* ---------- 没勾选的活动：搜索、勾选、一次设定模板 / Legends 或 WM / 类型 / 负责人 ---------- */
  const ub = { q: '', sel: new Set(), tid: '', brand: '', tick: '', person: '', busy: false };
  const ubHit = (title) => !ub.q || String(title || '').toLowerCase().includes(ub.q.toLowerCase());
  const ubKind = () => meta.templates.find((x) => x.id === ub.tid)?.kind || '';
  const ubTicks = (k) => (k === 'photo' ? [['non_all_soft', 'Non-All Soft'], ['all_soft', 'All Soft']] : [['visit', '上门了解'], ['vc', 'VC了解']]);
  const ubReady = () => { const k = ubKind(); return ub.sel.size && k && (k === 'normal' || (ub.brand && ub.tick && ub.person)); };
  function ubSeg(key, opts) {
    return `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-ub="${key}" data-v="${esc(v)}" aria-pressed="${ub[key] === v}">${esc(l)}</button>`).join('')}</div>`;
  }
  function ubSetHtml() {
    if (!ub.sel.size) return '';
    const k = ubKind();
    return `<div class="ub-row"><span class="ub-l">模板</span>${ubSeg('tid', meta.templates.map((x) => [x.id, x.name]))}</div>
      ${k === 'photo' || k === 'sales' ? `<div class="ub-row"><span class="ub-l">品牌</span>${ubSeg('brand', [['Legends', 'Legends'], ['WM', 'WM']])}</div>
      <div class="ub-row"><span class="ub-l">类型</span>${ubSeg('tick', ubTicks(k))}</div>
      <div class="ub-row"><span class="ub-l">负责人</span><select class="sel ub-person" aria-label="负责人"><option value="">选择负责人</option>${meta.people.map((p) => `<option value="${p.id}"${String(p.id) === ub.person ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>` : ''}
      <div class="ub-row"><button type="button" class="save-btn ub-apply"${ubReady() && !ub.busy ? '' : ' disabled'}>${ub.busy ? '套用中…' : `套用到 ${ub.sel.size} 个活动`}</button></div>`;
  }
  function ubRefresh() {
    document.querySelectorAll('[data-untagged]').forEach((n) => {
      const rows = [...n.querySelectorAll('tr[data-uid]')];
      rows.forEach((r) => { r.hidden = !(!ub.q || r.dataset.ut.includes(ub.q.toLowerCase())); const c = r.querySelector('.ub-ck'); if (c) c.checked = ub.sel.has(r.dataset.uid); });
      const vis = rows.filter((r) => !r.hidden), allOn = vis.length && vis.every((r) => ub.sel.has(r.dataset.uid));
      const b = n.querySelector('.ub-all'); if (b) { b.textContent = allOn ? '取消全选' : `全选${ub.q ? `（${vis.length}）` : ''}`; b.disabled = !vis.length; }
      const c = n.querySelector('.ub-n'); if (c) c.textContent = ub.sel.size ? `已选 ${ub.sel.size} 个` : '';
      const s = n.querySelector('.ub-set'); if (s) s.innerHTML = ubSetHtml();
    });
  }
  let ubToastT = null;
  function ubToast(text, undo) {
    let t = document.querySelector('.ub-toast');
    if (!t) { t = document.createElement('div'); t.className = 'ub-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    const ok = !/失败/.test(text);
    t.innerHTML = `<span class="ub-ic${ok ? '' : ' bad'}" aria-hidden="true">${ok ? '✓' : '!'}</span><span class="ub-msg">${esc(text)}</span>${undo ? '<button type="button" class="ub-undo">复原</button>' : ''}<button type="button" class="ub-x" aria-label="关闭">✕</button><i class="ub-bar"></i>`;
    t.hidden = false; t.classList.remove('in'); void t.offsetWidth; t.classList.add('in');
    clearTimeout(ubToastT); ubToastT = setTimeout(() => { t.hidden = true; }, 20000);
    t.querySelector('.ub-x').onclick = () => { clearTimeout(ubToastT); t.hidden = true; };
    const u = t.querySelector('.ub-undo'); if (u) u.onclick = async () => { u.disabled = true; try { await server('/api/events/bulk-ticks', { method: 'POST', body: { restore: true, items: undo } }); await loadData(); ubToast('已复原', null); } catch (e) { ubToast('复原失败：' + e.message, null); } };
  }
  async function ubApply() {
    if (!ubReady() || ub.busy) return;
    const k = ubKind();
    const items = [...ub.sel].map((id) => ({ id: Number(id), template_id: ub.tid, ...(k === 'normal' ? {} : { brand: ub.brand, person_id: Number(ub.person), [k === 'photo' ? 'soft' : 'sales_type']: ub.tick }) }));
    ub.busy = true; ubRefresh();
    try {
      const r = await server('/api/events/bulk-ticks', { method: 'POST', body: { items } });
      ub.sel.clear(); ub.busy = false; ub.q = '';
      await loadData();
      ubToast(`已更新 ${items.length} 个活动`, r.before);
    } catch (e) { ub.busy = false; ubRefresh(); ubToast('套用失败：' + e.message, null); }
  }
  document.addEventListener('input', (e) => {
    if (!e.target.classList?.contains('ub-q')) return;
    ub.q = e.target.value.trim();
    document.querySelectorAll('.ub-q').forEach((q) => { if (q !== e.target) q.value = e.target.value; });
    ubRefresh();
  });
  document.addEventListener('change', (e) => {
    if (e.target.classList?.contains('ub-ck')) { const id = e.target.closest('tr').dataset.uid; if (e.target.checked) ub.sel.add(id); else ub.sel.delete(id); ubRefresh(); }
    else if (e.target.classList?.contains('ub-person')) { ub.person = e.target.value; ubRefresh(); }
  });
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('.ub-all,[data-ub],.ub-apply'); if (!t) return;
    if (t.classList.contains('ub-apply')) return ubApply();
    if (t.classList.contains('ub-all')) {
      const n = t.closest('[data-untagged]'), vis = [...n.querySelectorAll('tr[data-uid]')].filter((r) => !r.hidden);
      const allOn = vis.every((r) => ub.sel.has(r.dataset.uid));
      vis.forEach((r) => (allOn ? ub.sel.delete(r.dataset.uid) : ub.sel.add(r.dataset.uid)));
    } else {
      const key = t.dataset.ub; ub[key] = t.dataset.v;
      if (key === 'tid') { ub.tick = ''; }
    }
    sfx.tick(); ubRefresh();
  });

  /* ---------- render ---------- */
  function render() {
    const ms = months();
    const opt = (v, label) => `<option value="${v}"${v === state.month ? ' selected' : ''}>${label}</option>`;
    $('month').innerHTML = years().slice().reverse().map((y) => `<optgroup label="${y}">${opt('Y' + y, y)}${ms.filter((m) => m.startsWith(y + '-')).reverse().map((m) => opt(m, monthLabel(m))).join('')}</optgroup>`).join('');
    document.querySelectorAll('[data-period]').forEach((s) => { s.textContent = periodLabel(); });
    document.querySelectorAll('[data-brand]').forEach((b) => { if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', String(b.dataset.brand === state.brand)); });
    document.querySelectorAll('.app').forEach((a) => { a.dataset.t = state.brand; });
    document.querySelectorAll('[data-brand-name]').forEach((s) => { s.textContent = brandName(state.brand); });
    document.querySelectorAll('[data-sample]').forEach((n) => { n.hidden = !data.sample; });
    const pm = new Set(periodMonths());
    const untagged = data.events.filter((e) => pm.has(e.month) && !BRANDS.includes(e.brand)).length;
    const missingBrand = data.events.filter((e) => pm.has(e.month) && !BRANDS.includes(e.brand)).sort((x, y) => String(x.date).localeCompare(String(y.date)));
    const ids = new Set(missingBrand.map((e) => String(e.id)));
    [...ub.sel].forEach((id) => { if (!ids.has(id)) ub.sel.delete(id); }); // 已经不在列表的不算
    const can = meta.canEdit;
    const listHtml = `<div class="untag-list"${ui.untagOpen ? '' : ' hidden'}>${can ? `<div class="ub-top"><input class="ub-q" type="search" placeholder="搜索活动名称" aria-label="搜索活动名称" value="${esc(ub.q)}"><button type="button" class="ghost-btn ub-all"></button><span class="ub-n"></span></div>` : ''}
      <div class="tw"><table class="mini"><thead><tr>${can ? '<th class="ub-c"></th>' : ''}<th>日期</th><th>添加的人</th><th>类型</th><th>活动名称</th></tr></thead><tbody>${
      missingBrand.map((e) => `<tr class="ub-open" data-open="${esc(String(e.id))}" tabindex="0" title="打开活动" data-uid="${esc(String(e.id))}" data-ut="${esc(String(e.title || '').toLowerCase())}"${ubHit(e.title) ? '' : ' hidden'}>${can ? `<td class="ub-c"><input type="checkbox" class="ub-ck" aria-label="${esc(e.title || '')}"${ub.sel.has(String(e.id)) ? ' checked' : ''}></td>` : ''}<td>${fmtDate(String(e.date))}</td><td>${esc(e.person || '—')}</td><td>${esc(e.type || '—')}</td><td class="raw">${esc(e.title || '—')}</td></tr>`).join('')
    }</tbody></table></div>${can ? '<div class="ub-set"></div>' : ''}</div>`;
    document.querySelectorAll('[data-untagged]').forEach((n) => {
      n.hidden = !untagged;
      if (!untagged) { n.innerHTML = ''; return; }
      n.innerHTML = `<button type="button" class="untag-toggle" aria-expanded="${ui.untagOpen}"><span>${periodLabel()} 有 ${untagged} 个活动没有勾选 Legends 或 WM，没有计入任何金额。</span><span class="untag-more">${ui.untagOpen ? '收起' : '查看是哪几个'}<i aria-hidden="true">▾</i></span></button>${listHtml}`;
    });
    ubRefresh();
    document.querySelectorAll('.nav-btn').forEach((b) => (b.dataset.page === state.page ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    $('photo').hidden = state.page !== 'photo';
    $('sales').hidden = state.page !== 'sales';
    $('rates').hidden = state.page !== 'rates';
    document.querySelectorAll('.controls > .sel, .controls > .seg').forEach((c) => { c.hidden = state.page === 'rates'; });
    if (state.page === 'photo') renderPhoto(); else if (state.page === 'sales') renderSales(); else renderRates();
    if (state.page !== 'rates') renderEvCard(state.page);
    if (state.page !== 'rates' && !$('rtm').hidden) renderRates();
  }
  /* ---------- 分析里的活动清单（只有管理员）：搜索、只看排除的、排除 / 加回 ---------- */
  const evState = { cat: 'photo', q: '', exOnly: false };
  const catTypes = (cat) => (cat === 'photo' ? PHOTO : SALES);
  function analysisEvents(cat) {
    const set = new Set(periodMonths());
    return data.events.filter((e) => set.has(e.month) && brandsNow().includes(e.brand) && catTypes(cat).includes(e.type))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.title).localeCompare(String(b.title)));
  }
  function renderEvCard(cat) {
    const el = document.querySelector(`[data-evcard="${cat}"]`);
    if (!el) return;
    el.hidden = !isAdmin;
    if (!isAdmin) return;
    const pm = periodMonths();
    if (pm.length && pm.every((m) => fx(m))) {
      el.disabled = true;
      el.innerHTML = '<span class="evc-t">Events In This Analysis</span><span class="evc-s">No Event List</span>';
      return;
    }
    el.disabled = false;
    const list = analysisEvents(cat), ex = list.filter((e) => e.excluded).length;
    el.innerHTML = `<span class="evc-t">Events In This Analysis</span><span class="evc-s">${int(list.length - ex)} Counted · ${int(ex)} Excluded</span><span class="evc-go">View List ›</span>`;
  }
  function drawEvList() {
    const cat = evState.cat, q = evState.q.trim().toLowerCase();
    let list = analysisEvents(cat);
    if (q) list = list.filter((e) => [e.title, e.person, e.brand, e.type, fmtDate(String(e.date))].join(' ').toLowerCase().includes(q));
    if (evState.exOnly) list = list.filter((e) => e.excluded);
    $('evm-title').textContent = `${cat === 'photo' ? 'Photo Selection' : 'Sales Analysis'} · ${periodLabel()}`;
    $('evm-count').textContent = `${int(list.length)} Events`;
    $('evm-ex').setAttribute('aria-pressed', String(evState.exOnly));
    $('evm-list').innerHTML = list.length ? list.map((e) => `<div class="evm-row${e.excluded ? ' off' : ''}" data-open="${e.id}" role="button" tabindex="0" title="Open Event">
        <span class="evm-date">${fmtDate(String(e.date))}</span>
        <span class="evm-main"><b>${esc(e.title || '—')}</b><small>${esc(e.person)} · ${esc(e.brand)} · ${esc(e.type)}</small></span>
        ${e.excluded ? '<span class="evm-tag">EXCLUDED</span>' : ''}
        <button type="button" class="${e.excluded ? 'save-btn' : 'ghost-btn'} evm-btn" data-toggle="${e.id}">${e.excluded ? 'Include' : 'Exclude'}</button></div>`).join('')
      : `<p class="empty">${evState.exOnly ? 'No Excluded Events.' : 'No Events.'}</p>`;
  }
  function openEvList(cat) { evState.cat = cat; evState.q = ''; evState.exOnly = false; $('evm-q').value = ''; $('evm').hidden = false; drawEvList(); $('evm-q').focus(); }
  function closeEvList() { $('evm').hidden = true; }
  async function toggleEx(id) {
    const e = data.events.find((x) => x.id === id);
    if (!e) return;
    const nv = !e.excluded;
    try {
      await server('/api/dashboard/exclude', { method: 'PUT', body: { id, excluded: nv } });
      data.events.forEach((x) => { if (x.id === id) x.excluded = nv; });
      sfx.success(); render(); drawEvList();
    } catch (err) { sfx.blip(); alert(err.message); }
  }
  // 点活动 → 在网站里打开活动详情（跟日历一样）
  const openEvent = (id) => toApp({ type: 'open-event', id });
  document.addEventListener('click', (ev) => {
    const card = ev.target.closest('[data-evcard]');
    if (card) { if (!card.disabled) openEvList(card.dataset.evcard); return; }
    if (ev.target.id === 'evm' || ev.target.closest('[data-evm-close]')) return closeEvList();
    const tg = ev.target.closest('[data-toggle]');
    if (tg) return void toggleEx(Number(tg.dataset.toggle));
    const row = ev.target.closest('[data-open]');
    if (row && !ev.target.closest('.ub-c')) openEvent(Number(row.dataset.open)); // 点勾选框只勾选，不打开
  });
  // 没勾选的列表：在一行上按 Enter 打开那个活动
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.matches?.('tr.ub-open')) openEvent(Number(ev.target.dataset.open));
  });
  document.addEventListener('keydown', (ev) => {
    if ($('evm').hidden) return;
    if (ev.key === 'Escape') closeEvList();
    else if (ev.key === 'Enter' && ev.target.matches?.('.evm-row')) openEvent(Number(ev.target.dataset.open));
  });
  $('evm-q').addEventListener('input', (ev) => { evState.q = ev.target.value; drawEvList(); });
  $('evm-ex').addEventListener('click', () => { evState.exOnly = !evState.exOnly; drawEvList(); });
  /* ---------- 固定数据的月份（2026 年 10、11 月） ---------- */
  const rateFix = (v) => (v == null ? '未设定' : money(Number(v)));
  function fixedRateKpi(rate) {
    if (state.brand !== 'all') return [rateFix(rate?.[state.brand]), state.brand + ' · 固定数据'];
    if (rate?.Legends == null && rate?.WM == null) return ['未设定', 'Legends / WM · 固定数据'];
    return [`${rateFix(rate?.Legends)} / ${rateFix(rate?.WM)}`, 'Legends / WM · 固定数据'];
  }
  function amountBars(el, rows, emptyMsg) {
    if (!rows.length) { el.innerHTML = `<p class="empty">${emptyMsg}</p>`; return; }
    const W = Math.max(260, el.clientWidth || 360), rowH = 36;
    const lab = (r) => 'RM ' + money(r.amount) + (r.n != null ? `  (${int(r.n)})` : '');
    const nameW = Math.max(...rows.map((r) => textW(r.person))) + 14;
    const amtW = Math.max(...rows.map((r) => textW(lab(r), 700))) + 14;
    const max = Math.max(1, ...rows.map((r) => r.amount)), x0 = nameW, x1 = W - amtW, H = rows.length * rowH;
    let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Total Amount By Person">`;
    rows.forEach((r, i) => {
      const y = i * rowH + 6, h = rowH - 12, cy = y + h / 2, w = (r.amount / max) * (x1 - x0);
      s += `<text class="lbl" x="${x0 - 10}" y="${cy}" dy="0.35em" text-anchor="end">${esc(r.person)}</text>`;
      s += `<rect class="gx" style="animation-delay:${(i * 0.09).toFixed(2)}s" x="${x0}" y="${y}" width="${w}" height="${h}" rx="6" fill="var(--gold)"/>`;
      s += `<text class="amt" x="${x0 + w + 8}" y="${cy}" dy="0.35em">${esc(lab(r))}</text>`;
    });
    el.innerHTML = s + '</svg>';
  }
  const dash = '<span style="color:var(--muted)">—</span>';
  function renderPhotoFixed(m) {
    const f = fx(m).photo || { brand: {}, people: [], rate: {} };
    const bs = brandsNow(), total = r2(bs.reduce((t, b) => t + (Number(f.brand?.[b]) || 0), 0));
    const [rv, rs] = fixedRateKpi(f.rate);
    $('p-rate').innerHTML = rateHtml(rv); $('p-rate-sub').textContent = rs;
    const rows = (f.people || []).filter((x) => (x.brand ? x.brand === state.brand : state.brand === 'all')).map((x) => ({ person: x.person, amount: Number(x.amount) || 0, n: x.n ?? null }));
    const n = rows.some((r) => r.n != null) ? rows.reduce((t, r) => t + (r.n || 0), 0) : null;
    $('p-non').textContent = n == null ? '—' : int(n);
    $('p-non-sub').textContent = n == null ? '固定数据 · 没有场次明细' : `${int(n)} events · 固定数据`;
    $('p-non-bar').style.width = '0%';
    $('p-amt').innerHTML = rm(total);
    $('p-amt-sub').textContent = state.brand === 'all' ? `Legends RM ${money(Number(f.brand?.Legends) || 0)} + WM RM ${money(Number(f.brand?.WM) || 0)}` : '固定数据';
    $('p-norate').hidden = true;
    $('p-donut').innerHTML = '<p class="empty">固定数据：没有 All Soft / Non-All Soft 明细。</p>';
    $('p-donut-sub').textContent = `${periodLabel()} · 固定数据`;
    // 组数跟每个人的明细一样，属于 Legends
    $('p-chart-title').textContent = f.groups != null && state.brand === 'Legends' ? `Events By Person (${int(f.groups)} 组)` : 'Events By Person';
    amountBars($('p-chart'), rows, '这个月只有品牌总数（固定数据），没有每个人的明细。');
    $('p-rows').innerHTML = rows.length
      ? rows.map((r) => `<tr><td>${esc(r.person)}</td><td>${r.n == null ? '' : int(r.n)}</td><td class="soft">${dash}</td><td class="bill b-first">${dash}</td><td class="bill">${dash}</td><td class="bill amt"><span class="op">=</span>${esc(money(r.amount))}</td></tr>`).join('')
      : '<tr><td colspan="6" style="text-align:left;color:var(--muted)">这个月只有品牌总数（固定数据），没有每个人的明细。</td></tr>';
    $('p-foot').innerHTML = `<tr><td>合计</td><td>${n == null ? '' : int(n)}</td><td class="soft">${dash}</td><td class="bill b-first">${dash}</td><td class="bill">${dash}</td><td class="bill amt"><span class="op">=</span>${esc(money(total))}</td></tr>`;
  }
  function renderSalesFixed(m) {
    const f = fx(m).sales || { people: [], rate: {} };
    const bs = brandsNow();
    const rows = (f.people || []).map((x) => {
      const parts = bs.filter((b) => x[b] != null).map((b) => [b, Number(x[b]) || 0]);
      return { person: x.person, parts, amount: r2(parts.reduce((t, p) => t + p[1], 0)) };
    }).filter((r) => r.parts.length);
    const total = r2(rows.reduce((t, r) => t + r.amount, 0));
    const byB = (b) => r2((f.people || []).reduce((t, x) => t + (Number(x[b]) || 0), 0));
    const [rv, rs] = fixedRateKpi(f.rate);
    $('s-rate').innerHTML = rateHtml(rv); $('s-rate-sub').textContent = rs;
    $('s-count').textContent = '—'; $('s-count-sub').textContent = '固定数据 · 没有次数明细';
    $('s-amt').innerHTML = rm(total);
    $('s-amt-sub').textContent = state.brand === 'all' ? `Legends RM ${money(byB('Legends'))} + WM RM ${money(byB('WM'))}` : '固定数据';
    $('s-norate').hidden = true;
    for (const key of ['visit', 'vc']) {
      $(`s-${key}-total`).textContent = '—'; $(`s-${key}-total-sub`).textContent = '固定数据：没有分 上门了解 / VC了解';
      $(`s-${key}-sub`).textContent = '固定数据';
      $(`s-${key}-chart`).innerHTML = '<p class="empty">固定数据：没有分 上门了解 / VC了解。</p>';
      $(`s-${key}-rows`).innerHTML = ''; $(`s-${key}-foot`).innerHTML = '';
    }
    // 固定数据：上门了解 / VC了解 两栏改成 Legends / WM 的金额；Rate 留空
    $('s-h1').textContent = 'Legends'; $('s-h2').textContent = 'WM';
    const amtOf = (x, b) => (state.brand !== 'all' && state.brand !== b) || x[b] == null ? '' : esc(money(Number(x[b]) || 0));
    const src = (f.people || []).filter((x) => rows.some((r) => r.person === x.person));
    $('s-rows').innerHTML = src.length
      ? src.map((x) => { const r = rows.find((y) => y.person === x.person); return `<tr><td>${esc(x.person)}</td><td>${amtOf(x, 'Legends')}</td><td>${amtOf(x, 'WM')}</td><td class="bill b-first"></td><td class="bill"></td><td class="bill amt"><span class="op">=</span>${esc(money(r.amount))}</td></tr>`; }).join('')
      : '<tr><td colspan="6" style="text-align:left;color:var(--muted)">没有数据。</td></tr>';
    const colTot = (b) => (state.brand !== 'all' && state.brand !== b ? '' : esc(money(byB(b))));
    $('s-foot').innerHTML = src.length ? `<tr><td>合计</td><td>${colTot('Legends')}</td><td>${colTot('WM')}</td><td class="bill b-first"></td><td class="bill"></td><td class="bill amt"><span class="op">=</span>${esc(money(total))}</td></tr>` : '';
  }
  const fixedNote = (c) => (c.fixedAmt != null ? `  ·  含固定数据 RM ${money(c.fixedAmt)}` : '');
  function renderPhoto() {
    if (!isYear() && fx(state.month)) return renderPhotoFixed(state.month);
    $('p-chart-title').textContent = 'Events By Person';
    const c = periodCalc('photo', periodMonths());
    const [rv, rs] = rateKpi('photo', c);
    $('p-rate').innerHTML = rateHtml(rv); $('p-rate-sub').textContent = rs;
    $('p-non').textContent = int(c.a);
    const pct = c.a + c.b ? Math.round((c.a / (c.a + c.b)) * 100) : 0;
    $('p-non-sub').textContent = `of ${int(c.a + c.b)} events · ${pct}%`;
    $('p-non-bar').style.width = pct + '%';
    $('p-amt').innerHTML = rm(c.amount); $('p-amt-sub').textContent = formula(c) + fixedNote(c);
    $('p-norate').hidden = !c.missing;
    document.querySelectorAll('[data-go-rates]').forEach((b) => { b.hidden = !isAdmin; });
    hbars($('p-chart'), c.rows, ['var(--gold)', 'var(--lilac)']);
    tableRows($('p-rows'), $('p-foot'), c.rows, { label: '合计', a: c.a, b: c.b, amount: c.amount, per: c.per }, 'photo');
    donut($('p-donut'), [{ label: 'Non-All Soft', value: c.a, color: 'var(--gold)', cls: 'in' }, { label: 'All Soft', value: c.b, color: 'var(--lilac)', cls: 'in in2' }]);
    $('p-donut-sub').textContent = `${int(c.a + c.b)} Total Events  |  ${int(c.b)} All Soft  |  ${int(c.a)} Non-All Soft`;
  }
  function renderSales() {
    if (!isYear() && fx(state.month)) return renderSalesFixed(state.month);
    $('s-h1').textContent = '上门了解'; $('s-h2').textContent = 'VC了解';
    const c = periodCalc('sales', periodMonths());
    const [rv, rs] = rateKpi('sales', c);
    $('s-rate').innerHTML = rateHtml(rv); $('s-rate-sub').textContent = rs;
    $('s-count').textContent = int(c.a + c.b);
    $('s-count-sub').textContent = `上门了解 ${int(c.a)} + VC了解 ${int(c.b)}`;
    $('s-amt').innerHTML = rm(c.amount); $('s-amt-sub').textContent = formula(c) + fixedNote(c);
    $('s-norate').hidden = !c.missing;
    tableRows($('s-rows'), $('s-foot'), c.rows, { label: '合计', a: c.a, b: c.b, amount: c.amount, per: c.per }, 'sales');
    typePanel('visit', '上门了解');
    typePanel('vc', 'VC了解');
  }

  /* ---------- motion ---------- */
  const calmMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function countUps() {
    if (calmMotion()) return;
    document.querySelectorAll(`#${state.page} .kpi-val, #${state.page} .tot-val`).forEach((el) => {
      const node = [...el.childNodes].reverse().find((n) => n.nodeType === 3 && /\d/.test(n.nodeValue));
      if (!node) return;
      const txt = node.nodeValue.trim();
      if (!/^[\d,]+(\.\d+)?$/.test(txt)) return;
      const target = Number(txt.replace(/,/g, '')), dec = txt.includes('.') ? 2 : 0, t0 = performance.now(), dur = 850;
      const step = (t) => {
        const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        node.nodeValue = k < 1 ? (target * e).toLocaleString('en-MY', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : txt;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }
  function enter(withSound) {
    const pg = $(state.page); if (!pg) return;
    pg.classList.remove('enter'); void pg.offsetWidth; pg.classList.add('enter');
    countUps();
    if (withSound && state.page !== 'rates') setTimeout(() => sfx.kaching(), 820);
  }

  /* ---------- sound effects: made in the browser, no audio files ---------- */
  const sfx = (() => {
    let ctx = null, on = true;
    try { on = localStorage.getItem('tlw-sound') !== '0'; } catch {}
    const ac = () => {
      if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ctx = new C(); }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    };
    function tone(freq, at, dur, type, vol, freqEnd) {
      const c = ac(); if (!c) return;
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at;
      o.type = type; o.frequency.setValueAtTime(freq, t);
      if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.03);
    }
    function air(at, dur, vol, f0, f1) {
      const c = ac(); if (!c) return;
      const buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime + at;
      src.buffer = buf; bp.type = 'bandpass'; bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(bp).connect(g).connect(c.destination); src.start(t); src.stop(t + dur);
    }
    const play = (fn) => () => { if (!on) return; try { fn(); } catch {} };
    return {
      get on() { return on; },
      set(v) { on = v; try { localStorage.setItem('tlw-sound', v ? '1' : '0'); } catch {} },
      tick: play(() => tone(1500, 0, 0.07, 'sine', 0.05, 950)),
      whoosh: play(() => { air(0, 0.34, 0.07, 280, 3200); tone(520, 0.02, 0.22, 'sine', 0.02, 880); }),
      chime: play(() => { tone(1318.5, 0, 0.55, 'sine', 0.035); tone(1975.5, 0.08, 0.7, 'sine', 0.025); }),
      // cash-register "ka-ching": a short metallic click, then a bright bell with a few inharmonic partials
      kaching: play(() => {
        air(0, 0.05, 0.14, 2500, 7000); air(0.05, 0.04, 0.08, 3500, 8000);
        tone(2637, 0.09, 1.0, 'sine', 0.05); tone(3520, 0.09, 0.8, 'sine', 0.03); tone(5274, 0.1, 0.55, 'sine', 0.016);
        tone(1975.5, 0.09, 0.7, 'triangle', 0.02); tone(2637, 0.2, 0.7, 'sine', 0.02);
      }),
      success: play(() => { tone(1046.5, 0, 0.2, 'triangle', 0.05); tone(1318.5, 0.09, 0.22, 'triangle', 0.05); tone(1568, 0.18, 0.5, 'triangle', 0.05); }),
      remove: play(() => { tone(700, 0, 0.14, 'triangle', 0.05); tone(440, 0.1, 0.32, 'triangle', 0.05); }),
      blip: play(() => tone(330, 0, 0.12, 'triangle', 0.05, 260)),
      up: play(() => { tone(520, 0, 0.28, 'sine', 0.045, 1320); air(0, 0.25, 0.04, 600, 4000); }),
    };
  })();
  function syncSoundBtn() { const b = $('snd'); if (b) { b.setAttribute('aria-pressed', String(sfx.on)); b.title = sfx.on ? '声音：开' : '声音：关'; } }

  /* ripple on buttons */
  document.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest && e.target.closest('.nav-btn, .seg button, .save-btn, .ghost-btn, .snd-btn, .to-top');
    if (!btn || calmMotion()) return;
    const r = btn.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2.2, dot = document.createElement('span');
    dot.className = 'ripple'; dot.style.width = dot.style.height = size + 'px';
    dot.style.left = (e.clientX - r.left - size / 2) + 'px'; dot.style.top = (e.clientY - r.top - size / 2) + 'px';
    btn.appendChild(dot); setTimeout(() => dot.remove(), 650);
  });

  /* ---------- events ---------- */
  $('month').addEventListener('change', (e) => { sfx.tick(); state.month = e.target.value; render(); enter(true); });
  $('snd').addEventListener('click', () => { sfx.set(!sfx.on); syncSoundBtn(); if (sfx.on) sfx.kaching(); });
  syncSoundBtn();
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.untag-toggle'); if (!b) return;
    ui.untagOpen = !ui.untagOpen; sfx.tick();
    ub.q = ''; ub.sel.clear(); document.querySelectorAll('.ub-q').forEach((q) => { q.value = ''; }); ubRefresh();
    document.querySelectorAll('[data-untagged]').forEach((n) => {
      const t = n.querySelector('.untag-toggle'), l = n.querySelector('.untag-list'), m = n.querySelector('.untag-more');
      if (t) t.setAttribute('aria-expanded', String(ui.untagOpen));
      if (l) l.hidden = !ui.untagOpen;
      if (m) m.firstChild.nodeValue = ui.untagOpen ? '收起' : '查看是哪几个';
    });
  });

  /* ---------- guided tour ---------- */
  // 导览（中 / 英）：在网站里每个分页只看那一页的步骤；admin = 只有管理员看得到的部分
  const EN = (new URLSearchParams(location.search).get('lang') || '') === 'en';
  const L = (zh, en) => (EN ? en : zh);
  const ALL_TOUR = [
    { title: L('欢迎！', 'Welcome!'), text: L('花 30 秒，带你看一遍这一页怎么用。可以随时按「跳过」。', 'A 30-second tour of this page. You can skip at any time.') },
    { page: 'photo', sel: '#month', title: L('选年份 / 月份', 'Pick a year / a month'), text: L('选一个月份就看那个月的数字；选年份（例如「2026」）看全年合计。打开时会自动是这个月。', 'Pick a month to see its numbers, or a year (e.g. "2026") for the whole year. It opens on the current month.') },
    { page: 'photo', sel: '.seg', title: L('切换品牌', 'Switch brand'), text: L('合并 = The Legend Wedding + WM。也可以只看 Legends 或 WM。', 'All = The Legend Wedding + WM. You can also look at Legends or WM only.') },
    { page: 'photo', sel: '#photo .kpis', title: L('重点数字', 'Key numbers'), text: L('最大的卡片是 Total Amount，旁边是 Rate 和 Non-All Soft 场次。', 'The big card is the Total Amount; next to it are the rate and the number of Non-All Soft events.') },
    { page: 'photo', sel: '[data-evcard="photo"]', admin: true, title: L('分析里的活动', 'Events in this analysis'), text: L('点这里看算进来的每一个活动，可以搜索、打开、排除或加回。', 'Tap here to see every event that counts. You can search, open, exclude or include them.') },
    { page: 'photo', sel: '#p-chart', up: '.card', title: L('每个人', 'Per person'), text: L('谁做了几场、各自 Non-All Soft 的 Total Amount。负责人就是活动上选的 Person In Charge。', 'How many events each person did and their Total Amount of Non-All Soft, by the Person In Charge chosen on each event.') },
    { page: 'photo', sel: '#p-rows', up: '.card', title: L('算式', 'The sum'), text: L('每一行：场次 × Rate = Total Amount，只算 Non-All Soft。', 'Each row: count × rate = Total Amount, Non-All Soft only.') },
    { page: 'sales', sel: '#month', title: L('选年份 / 月份和品牌', 'Pick a year / a month and brand'), text: L('跟 Photo Selection 一样，上面选年份或月份，还有品牌。', 'Same as Photo Selection: pick a year or a month, and the brand, at the top.') },
    { page: 'sales', sel: '#sales .kpis', title: L('重点数字', 'Key numbers'), text: L('Grand Total 是这个月的销售合计，旁边是 Rate 和次数。', 'Grand Total is the sales total for the period, with the rate and the count beside it.') },
    { page: 'sales', sel: '[data-evcard="sales"]', admin: true, title: L('分析里的活动', 'Events in this analysis'), text: L('点这里看算进来的上门了解和 VC了解，可以排除或加回。', 'Tap here to see the Visit and VC events that count, and exclude or include them.') },
    { page: 'sales', sel: '#sales .tot-card', up: '.grid2', title: L('上门了解和 VC了解', 'Visit and VC'), text: L('两种了解各自的合计，下面写着 次数 × Rate。', 'The total for each kind, with count × rate underneath.') },
    { page: 'sales', sel: '#s-visit-card', title: L('每个人的次数', 'Count per person'), text: L('柱状图看谁做得最多，下面的小表写清楚 次数 × Rate = Total。', 'The bars show who did the most; the table shows count × rate = total.') },
    { page: 'rates', sel: '#rates-grid .rate-group', title: L('改 Rate', 'Change a rate'), text: L('按「改 Rate」，填新的 Rate 和从哪天开始，再按保存。那天之前的活动还是用旧的 Rate。', 'Tap "Change rate", enter the new rate and the start date, then save. Events before that date keep the old rate.') },
    { page: 'rates', sel: '#rates-grid .rate-group', title: L('查看记录', 'History'), text: L('「查看记录」列出每一次改过的 Rate，也可以删除排错的那一笔。', '"History" lists every rate change; you can delete one that was entered by mistake.') },
    { title: L('完成！', 'Done!'), text: L('想再看一次，随时按右上角的 ? 按钮。', 'To see this again, tap the ? button at the top any time.') },
  ];
  // 网站里：只留这一页的步骤；单独打开 Dashboard：全部
  const EMBED = document.documentElement.classList.contains('embed');
  // ⓘ：点一下打开，再点或点别的地方关闭
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.tip-btn');
    document.querySelectorAll('.tip-bub').forEach((x) => { if (!b || x !== b.nextElementSibling) { x.hidden = true; x.previousElementSibling?.setAttribute('aria-expanded', 'false'); } });
    if (b) { const x = b.nextElementSibling; x.hidden = !x.hidden; b.setAttribute('aria-expanded', String(!x.hidden)); }
    // 缺 Rate：去 Rates 页（网站里叫外面的 App 换页）
    if (e.target.closest('[data-go-rates]')) openRateDlg(state.page === 'sales' ? 'sales' : 'photo');
    const rc = e.target.closest('[data-rate-open]'); if (rc) openRateDlg(rc.dataset.rateOpen);
  });
  const START_PAGE = new URLSearchParams(location.search).get('page') || 'photo';
  const TOUR = ALL_TOUR.filter((s) => !s.page || !EMBED || s.page === START_PAGE);
  const tour = { i: -1, spot: null, tip: null, block: null, raf: 0 };
  function tourTarget(st) {
    if (!st.sel) return null;
    let el = document.querySelector(st.sel);
    if (el && st.up) el = el.closest(st.up) || el;
    return el && el.offsetParent !== null ? el : null;
  }
  function tourPlace() {
    if (tour.i < 0) return;
    const st = TOUR[tour.i], el = tourTarget(st), pad = 8, W = innerWidth, H = innerHeight;
    const tip = tour.tip, tw = Math.min(380, W - 24);
    tip.style.width = tw + 'px';
    if (!el) {
      Object.assign(tour.spot.style, { left: W / 2 + 'px', top: H / 2 + 'px', width: '0px', height: '0px' });
      Object.assign(tip.style, { left: (W - tw) / 2 + 'px', top: Math.max(12, (H - tip.offsetHeight) / 2) + 'px' });
      return;
    }
    const r = el.getBoundingClientRect();
    Object.assign(tour.spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    const th = tip.offsetHeight, gap = pad + 14, clampTop = (v) => Math.min(Math.max(12, v), H - th - 12);
    let left = Math.min(Math.max(12, r.left), W - tw - 12), top;
    if (r.bottom + gap + th <= H - 12) top = r.bottom + gap;                       // below
    else if (r.top - gap - th >= 12) top = r.top - gap - th;                       // above
    else if (r.right + gap + tw <= W - 12) { left = r.right + gap; top = clampTop(r.top); }   // right side
    else if (r.left - gap - tw >= 12) { left = r.left - gap - tw; top = clampTop(r.top); }    // left side
    else top = H - th - 12;                                                         // nothing fits: bottom
    Object.assign(tip.style, { left: left + 'px', top: top + 'px' });
  }
  function tourShow() {
    const st = TOUR[tour.i], last = tour.i === TOUR.length - 1;
    tour.tip.innerHTML = `<div class="tour-step">${tour.i + 1} / ${TOUR.length}</div><h3 id="tour-title">${st.title}</h3><p>${st.text}</p>
      <div class="tour-dots">${TOUR.map((_, k) => `<i class="${k === tour.i ? 'on' : ''}"></i>`).join('')}</div>
      <div class="tour-btns"><button type="button" class="ghost-btn" data-tour="skip">${last ? '关闭' : '跳过'}</button><span></span>
      ${tour.i > 0 ? '<button type="button" class="ghost-btn" data-tour="prev">上一步</button>' : ''}
      <button type="button" class="save-btn" data-tour="next">${last ? '开始使用' : '下一步'}</button></div>`;
    const switching = st.page && st.page !== state.page;
    if (switching) go(st.page); else sfx.tick();
    const el = tourTarget(st);
    if (el) el.scrollIntoView({ block: 'center', behavior: 'auto' });
    tourPlace();
    setTimeout(tourPlace, switching && !calmMotion() ? 760 : 60);
    const nx = tour.tip.querySelector('[data-tour="next"]'); if (nx) nx.focus({ preventScroll: true });
  }
  function tourStart() {
    if (tour.i >= 0) return;
    const host = document.querySelector('.app');
    tour.block = document.createElement('div'); tour.block.className = 'tour-block';
    tour.spot = document.createElement('div'); tour.spot.className = 'tour-spot';
    tour.tip = document.createElement('div'); tour.tip.className = 'tour-tip';
    tour.tip.setAttribute('role', 'dialog'); tour.tip.setAttribute('aria-modal', 'true'); tour.tip.setAttribute('aria-labelledby', 'tour-title');
    host.append(tour.block, tour.spot, tour.tip);
    tour.i = 0; tourShow();
  }
  function tourEnd() {
    if (tour.i < 0) return;
    tour.i = -1; [tour.block, tour.spot, tour.tip].forEach((n) => n && n.remove());
    try { localStorage.setItem(TOUR_KEY, '1'); } catch {}
    if (EMBED) { try { window.parent.markTourSeen?.(START_PAGE); } catch {} }
    if (!EMBED && state.page !== 'photo') go('photo');
    $('tour-btn').focus({ preventScroll: true });
  }
  function tourStep(d) { const n = tour.i + d; if (n < 0) return; if (n >= TOUR.length) { sfx.kaching(); tourEnd(); return; } tour.i = n; tourShow(); }
  $('tour-btn').addEventListener('click', () => { tourStart(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-tour]'); if (!b) return;
    const a = b.dataset.tour; if (a === 'next') tourStep(1); else if (a === 'prev') tourStep(-1); else { sfx.tick(); tourEnd(); }
  });
  document.addEventListener('keydown', (e) => {
    if (tour.i < 0) return;
    if (e.key === 'Escape') { e.preventDefault(); tourEnd(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); tourStep(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); tourStep(-1); }
    else if (e.key === 'Tab') { const f = [...tour.tip.querySelectorAll('button')]; const i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
  });
  const tourRe = () => { cancelAnimationFrame(tour.raf); tour.raf = requestAnimationFrame(tourPlace); };
  window.addEventListener('resize', tourRe); window.addEventListener('scroll', tourRe, { passive: true });
  const TOUR_KEY = 'tlw-tour-done' + (EMBED ? '-' + START_PAGE : '');
  let tourSeen = false; try { tourSeen = localStorage.getItem(TOUR_KEY) === '1'; } catch {}
  // 网站里：只有新注册、这一页还没看过导览的人才会自动开始（帐号上记着）；单独打开 Dashboard：这台装置第一次
  const autoTour = EMBED ? new URLSearchParams(location.search).get('tour') === '1' : !tourSeen;
  if (autoTour) setTimeout(tourStart, 1600);
  const toTop = $('to-top');
  const showTop = () => toTop.classList.toggle('show', window.scrollY > 360);
  window.addEventListener('scroll', showTop, { passive: true }); showTop();
  toTop.addEventListener('click', () => { sfx.up(); window.scrollTo({ top: 0, behavior: calmMotion() ? 'auto' : 'smooth' }); });
  document.querySelectorAll('.seg [data-brand]').forEach((b) => b.addEventListener('click', () => {
    sfx.tick();
    const apply = () => { state.brand = b.dataset.brand; render(); enter(true); };
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 淡入淡出：旧内容和新内容在同一个位置交叉变透明度
    if (document.startViewTransition && !calm) document.startViewTransition(apply);
    else if (!calm) { const m = document.querySelector('.main'); m.style.transition = 'opacity .22s ease'; m.style.opacity = '0'; setTimeout(() => { apply(); m.style.opacity = '1'; }, 220); }
    else apply();
  }));
  function go(page) { state.page = ['sales', 'rates'].includes(page) && (page !== 'rates' || isAdmin) ? page : 'photo'; try { history.replaceState(null, '', '#' + state.page); } catch {} sfx.whoosh(); render(); enter(true); window.scrollTo({ top: 0 }); }
  document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => go(b.dataset.page)));
  window.addEventListener('hashchange', () => { const p = location.hash.slice(1); if (p !== state.page && ['photo', 'sales', 'rates'].includes(p)) go(p); });
  document.addEventListener('click', (e) => {
    const t = (sel) => e.target.closest && e.target.closest(sel);
    let el;
    if ((el = t('[data-edit]'))) { sfx.tick(); ui.edit = el.dataset.edit; ui.armed = null; renderRates(); return; }
    if (t('[data-cancel]')) { sfx.tick(); ui.edit = null; renderRates(); return; }
    if ((el = t('[data-hist]'))) { sfx.tick(); const k = el.dataset.hist; ui.hist.has(k) ? ui.hist.delete(k) : ui.hist.add(k); ui.armed = null; renderRates(); return; }
    if ((el = t('[data-del]'))) {
      const k = el.dataset.del;
      const [b, cat, from] = k.split('|');
      // 先问「确定要删除吗？」（用网站同一个弹窗）
      const ask = window.parent?.confirmBox;
      const lang = new URLSearchParams(location.search).get('lang') || 'zh';
      const title = lang === 'en' ? `Delete this rate (${b}, from ${fmtDate(from)})?` : `确定要删除这个 Rate（${b}，${fmtDate(from)} 起）吗？`;
      const text = lang === 'en' ? 'Events on those dates will use the previous rate.' : '那些日期的活动会改用之前的 Rate。';
      Promise.resolve(ask ? ask({ title, text, ok: lang === 'en' ? 'Delete' : '删除' }) : window.confirm(title)).then((yes) => { if (yes) deleteRate(b, cat, from); });
      return;
    }
    if ((el = t('[data-save]'))) {
      const card = el.closest('.rate-card'), [b, cat] = card.dataset.key.split('|');
      const v = Number(card.querySelector('[data-rf="rate"]').value), from = card.querySelector('[data-rf="from"]').value, msg = card.querySelector('.rf-msg');
      if (!(v > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(from) || from < DATA_START + '-01') { sfx.blip(); msg.hidden = false; msg.textContent = '请输入 Rate，并选 2026 年 10 月 1 日或之后的日期。'; return; }
      const rate = Math.round(v * 100) / 100, inList = RATE_LIST[cat].includes(rate);
      ui.edit = null; saveRate(b, cat, from, inList ? rate : null, inList ? null : rate);
    }
  });
  /* ---------- Rate 卡 → 弹层：跟 Rates 设置一模一样的模块（Legends + WM 两张卡、改 Rate、查看记录） ---------- */
  const rtm = { cat: 'photo', back: null };
  function openRateDlg(cat) {
    if (!isAdmin) return;
    rtm.cat = cat; rtm.back = document.activeElement;
    ui.edit = null; ui.armed = null;
    $('rtm').hidden = false; sfx.tick();
    renderRates();
    $('rtm').querySelector('button')?.focus();
  }
  function closeRateDlg() { $('rtm').hidden = true; ui.edit = null; ui.armed = null; try { rtm.back?.focus(); } catch {} }
  $('rtm').addEventListener('click', (e) => { if (e.target === $('rtm') || e.target.closest('[data-rtm-close]')) closeRateDlg(); });
  document.addEventListener('keydown', (e) => {
    if (!$('rtm').hidden && e.key === 'Escape') { closeRateDlg(); return; }
    const c = e.target.closest?.('[data-rate-open]');
    if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openRateDlg(c.dataset.rateOpen); }
  });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(render, 120); });

  const startPage = new URLSearchParams(location.search).get('page') || location.hash.slice(1);
  state.page = ['sales', 'rates'].includes(startPage) ? startPage : 'photo';
  api.setData(SAMPLE);
  loadData();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { render(); enter(); }); else enter();
})();
