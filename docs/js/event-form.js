// event-form.js — 活动表单、新增标签 · Event form and new label
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 活动：表单 ----------------
let form = null;
// 负责人的选项：这个日历里的所有人（包括管理员）
let calPeople = null;
async function ensurePeople(force = false) {
  if (calPeople && !force) return calPeople;
  try { calPeople = await api("/api/people"); } catch { calPeople = calPeople || []; }
  return calPeople;
}
document.addEventListener("change", (e) => { if (e.target.matches?.("[data-person]") && form) { form.person_id = e.target.value; form.miss?.delete("person_id"); e.target.closest(".tick-f")?.classList.remove("miss"); } });
// 活动表单的草稿：停止输入 1 秒后存在这台装置；下次打开同一个（或新活动）时恢复；保存成功后清掉
const DRAFT_KEYS = ["title", "all_day", "date", "st", "et", "template_id", "label_id", "brand", "soft", "sales_type", "person_id", "notes", "ptext", "extra", "repeat", "reminders", "location", "url", "date2", "tz"];
const draftKey = (f) => `draft:ev:u${f.uid}:${f.cal || "-"}:${f.id || "new"}`; // 每个帐号分开；旧的草稿没有写是谁的，不自动填
const draftSnap = (f) => JSON.stringify(Object.fromEntries(DRAFT_KEYS.map((k) => [k, f[k] ?? ""])));
let draftTimer = null;
function saveDraftNow() {
  clearTimeout(draftTimer);
  const f = form; if (!f || !$("#ev-form")) return;
  readForm();
  const snap = draftSnap(f);
  if (snap === f.base) { store.set(draftKey(f), null); f.draftSaved = false; }
  else { store.set(draftKey(f), JSON.stringify({ at: Date.now(), v: JSON.parse(snap) })); f.draftSaved = true; }
  const st = $("#f-saved"); if (st && !f.restored) st.innerHTML = f.draftSaved ? `✓ ${t("draft_saved")}` : "";
}
function scheduleDraft() { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraftNow, 1000); }
async function openForm(ev, day, hour = null) {
  await ensurePeople();
  form = ev ? {
    // 有自己时区的活动：日期、时间用那个时区显示和修改
    id: ev.id, title: ev.title, all_day: !!ev.all_day, tz: ev.all_day ? "" : ev.time_zone || "",
    date: ymdIn(ev.start, !ev.all_day && ev.time_zone), date2: ev.end ? ymdIn(ev.end, !ev.all_day && ev.time_zone) : ymdIn(ev.start, !ev.all_day && ev.time_zone),
    st: ev.all_day ? "10:00" : hmIn(ev.start, ev.time_zone), et: ev.end && !ev.all_day ? hmIn(ev.end, ev.time_zone) : "",
    template_id: ev.template_id || "", brand: ev.brand || "", soft: ev.soft || "", sales_type: ev.sales_type || "", label_id: ev.label_id || "", notes: ev.notes || "",
    person_id: ev.person_id ? String(ev.person_id) : "", extra: { ...(ev.extra || {}) }, repeat: rpFrom(ev.repeat),
    reminders: Array.isArray(ev.reminders) ? ev.reminders.map((r) => ({ ...r })) : null, remind: ev.remind !== 0 && ev.remind !== false, location: ev.location || "", url: ev.url || "", files: ev.files || [],
  } : { id: null, title: "", all_day: hour == null, tz: "", date: day || ymdIn(Date.now()), st: hour == null ? "10:00" : `${pad(hour)}:00`, et: hour == null ? "11:00" : `${pad(Math.min(23, hour + 1))}:${hour >= 23 ? "59" : "00"}`,
      template_id: "", brand: "", soft: "", sales_type: "", label_id: "", notes: "", person_id: "", extra: {}, repeat: rpBlank(),
      reminders: [], location: "", url: "", files: [] }; // 新活动预设不提醒
  form.uid = SESSION.uid; form.cal = String(ev?.calendar_id || SESSION.cal); // 打开表单时的帐号和日历：之后换了也存回这里
  form.ptext = ""; form.errs = {};
  if (!form.date2 || form.date2 < form.date) form.date2 = form.date; // 结束日期（跨几天的活动）
  // 重复活动：改之前的设定和日期（保存时问「只有这个 / 这个和以后的 / 全部」）
  form.inSeries = !!ev?.repeat; form.rp0 = JSON.stringify(rpBody(form.repeat)); form.date0 = form.date;
  form.rem0 = JSON.stringify(form.reminders); form.newFiles = [];
  form.base = draftSnap(form);
  try {
    const d = JSON.parse(store.get(draftKey(form)) || "null");
    if (d && Date.now() - d.at < 14 * 86400_000 && JSON.stringify(d.v) !== form.base) { Object.assign(form, d.v); form.restored = true; }
  } catch {}
  drawForm();
}
// 模板自己加的栏位（打字 / 按钮 / 下拉 / 日期 / 数额）
const xFields = (f) => tplOf(f.template_id)?.fields || [];
function extraHtml(f) {
  const list = xFields(f); if (!list.length) return "";
  const ex = f.extra || {};
  const ctl = (x) => {
    const v = ex[x.id] ?? "", lab = `aria-label="${esc(x.name)}"`;
    if (x.type === "buttons") return `<div class="seg" role="group" ${lab}>${x.options.map((o) => `<button type="button" data-xb="${esc(x.id)}" data-v="${esc(o)}" aria-pressed="${v === o}">${esc(o)}</button>`).join("")}</div>`;
    if (x.type === "select") return `<select class="input" data-x="${esc(x.id)}" ${lab}><option value="">${t("xf_pick")}</option>${x.options.map((o) => `<option${v === o ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
    if (x.type === "date") return `<input class="input" type="date" data-x="${esc(x.id)}" value="${esc(v)}" ${lab}>`;
    if (x.type === "amount") return `<input class="input" data-x="${esc(x.id)}" inputmode="decimal" placeholder="0.00" value="${esc(v)}" ${lab}>`;
    return `<input class="input" data-x="${esc(x.id)}" maxlength="500" value="${esc(v)}" ${lab}>`;
  };
  return `<div class="ticks">${list.map((x) => `<div class="tick-f${f.miss?.has("x:" + x.id) ? " miss" : ""}" data-req="x:${esc(x.id)}"><span class="tick-l">${esc(x.name)}${x.required ? " <i>*</i>" : ""}</span>${ctl(x)}</div>`).join("")}</div>`;
}
function tickHtml(f) {
  const tpl = tplOf(f.template_id);
  if (!tpl || tpl.kind === "normal") return "";
  const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-tick="${key}" data-v="${v}" aria-pressed="${f[key] === v}">${esc(l)}</button>`).join("")}</div>`;
  const ppl = calPeople || [];
  const req = (k, label, inner) => `<div class="tick-f${f.miss?.has(k) ? " miss" : ""}" data-req="${k}"><span class="tick-l">${label} <i>*</i></span>${inner}</div>`;
  const personSel = `<select class="input" id="f-person" data-person aria-label="${t("person_ic")}">
    <option value="">${t("choose_person")}</option>${ppl.map((u) => `<option value="${u.id}"${String(f.person_id || "") === String(u.id) ? " selected" : ""}>${esc((u.emoji ? u.emoji + " " : "") + u.name)}</option>`).join("")}</select>`;
  const L = (k) => tplLabel(tpl, k);
  return `<div class="ticks">${req("brand", esc(L("brand")), seg("brand", [["Legends", L("Legends")], ["WM", L("WM")]]))}
    ${tpl.kind === "photo" ? req("soft", esc(L("type")), seg("soft", [["non_all_soft", L("non_all_soft")], ["all_soft", L("all_soft")]])) : req("sales_type", esc(L("type")), seg("sales_type", [["visit", L("visit")], ["vc", L("vc")]]))}
    ${req("person_id", esc(L("person")), personSel)}</div>`;
}
// 必填栏位的名字：模板里改过就用改过的，没改用默认
const TPL_FIELDS = { photo: ["brand", "type", "person"], sales: ["brand", "type", "person"] };
const TPL_OPTS = { brand: ["Legends", "WM"], type: { photo: ["non_all_soft", "all_soft"], sales: ["visit", "vc"] } };
function tplLabel(tpl, k) {
  const def = { brand: t("brand"), type: t("tick_type"), person: t("person_ic"), Legends: "Legends", WM: "WM", non_all_soft: "Non-All Soft", all_soft: "All Soft", visit: t("visit"), vc: t("vc") };
  return (tpl?.labels && tpl.labels[k]) || def[k] || k;
}
// 模板写清楚是做什么的：选片 (Photo Selection)、了解 (Sales)、普通（下面列出它的标签）
const tplName = (x) => `${x.name}${x.kind === "photo" ? " (Photo)" : x.kind === "sales" ? " (Sales)" : ""}`; // 选片 (Photo)、了解 (Sales)
// 标签按钮（全部标签；跟模板无关）
const labBtns = (f, withAdd) => `<div class="labels">${(state.config.labelList || []).map((l) => `<button type="button" class="lab" data-lab="${esc(l.id)}" style="--c:${esc(labelHex(l.color))};--ink:${inkOf(labelHex(l.color))}" aria-pressed="${f.label_id === l.id}" aria-label="${esc(l.name)}" title="${esc(l.name)}"><i></i></button>`).join("")}
    ${withAdd ? `<button type="button" class="lab add" id="add-lab" aria-label="${t("new_label")}" title="${t("new_label")}">+</button>` : ""}</div>`;
// 按标签只选标签（跟模板无关）；再按一次取消
function pickLabel(f, el) {
  f.label_id = f.label_id === el.dataset.lab ? "" : el.dataset.lab;
}
// 活动表单：分成几段（标题 + 模板 / 时间 / 标签和必填 / 备注），每段左边有小图示；手机上保存按钮在右上角
function efLabels(f, withAdd) {
  return labBtns(f, withAdd);
}
// ---------------- 重复（跟 TimeTree 一样：常用的几个 + 自订）----------------
const RP_FREQS = ["daily", "weekly", "monthly", "yearly"];
const ymdAdd = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const ymdDow = (ymd) => new Date(ymd + "T00:00:00Z").getUTCDay(); // 0 = 星期日
const wdName = (i) => fmtDay(ymdAdd("2026-12-13", i), { weekday: "long" }); // 2026-12-13 是星期日
const WD_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 星期一 … 星期日
const NTHS = [1, 2, 3, 4, 5, -1];
const nthName = (n) => t("rp_n" + (n === -1 ? "last" : n));          // 第1个 / first
const nthShort = (n) => t("rp_s" + (n === -1 ? "last" : n));         // 第1个 / 1st
const dayOf = (date) => Number(date.slice(8));
const nthOf = (date) => [Math.ceil(dayOf(date) / 7), ymdDow(date)];
const rpBlank = () => ({ freq: "", every: 1, weekdays: [], monthly_by: "date", monthdays: [], nth: [], until: "" });
const rpFrom = (r) => (r ? { freq: r.freq, every: r.every || 1, weekdays: r.weekdays || [], monthly_by: r.monthly_by || "date", monthdays: r.monthdays || [], nth: r.nth || [], until: r.until_date || "" } : rpBlank());
// 送到后端的重复设定（不重复 → null）
function rpBody(r) {
  if (!r?.freq) return null;
  const m = r.freq === "monthly";
  return { freq: r.freq, every: Math.max(1, Math.min(99, Math.round(Number(r.every)) || 1)),
    weekdays: r.freq === "weekly" ? [...(r.weekdays || [])].sort() : null,
    monthly_by: m ? r.monthly_by || "date" : null,
    monthdays: m && r.monthly_by !== "nth" ? [...(r.monthdays || [])].sort((a, b) => a - b) : null,
    nth: m && r.monthly_by === "nth" ? (r.nth || []).map((p) => [...p]) : null,
    until_date: r.until || null };
}
// 跟活动日期一样的就不用另外记（例如每周只选了活动那天的星期几）
function rpNormalize(r, date) {
  const x = { ...r, weekdays: [...(r.weekdays || [])], monthdays: [...(r.monthdays || [])], nth: (r.nth || []).map((p) => [...p]) };
  if (x.weekdays.length === 1 && x.weekdays[0] === ymdDow(date)) x.weekdays = [];
  if (x.monthdays.length === 1 && x.monthdays[0] === dayOf(date)) x.monthdays = [];
  if (x.nth.length === 1 && x.nth[0].join() === nthOf(date).join()) x.nth = [];
  return x;
}
// TimeTree 的常用选项（跟着活动日期）
function rpPresets(date) {
  return [
    { l: t("rp_none"), r: rpBlank() },
    { l: t("rp_daily"), r: { ...rpBlank(), freq: "daily" } },
    { l: t("rp_weekly"), r: { ...rpBlank(), freq: "weekly" } },
    { l: t("rp_monthly"), r: { ...rpBlank(), freq: "monthly" } },
    { l: t("rp_yearly"), r: { ...rpBlank(), freq: "yearly" } },
  ];
}
// 这一天是不是其中一次（跟后端 repeat.mts 的 hits 一样）：用来算「重复几次后」的最后一天
function rpHits(r, first, d) {
  if (d < first) return false;
  const every = r.every || 1, diff = (a, b2) => Math.round((Date.parse(b2) - Date.parse(a)) / 86400000);
  const [fy, fm, fd] = first.split("-").map(Number), [y, m, day] = d.split("-").map(Number);
  if (r.freq === "daily") return diff(first, d) % every === 0;
  if (r.freq === "weekly") {
    const days = r.weekdays?.length ? r.weekdays : [ymdDow(first)], mon = ymdAdd(first, -((ymdDow(first) + 6) % 7));
    return days.includes(ymdDow(d)) && Math.floor(diff(mon, d) / 7) % every === 0;
  }
  if (r.freq === "monthly") {
    if (((y - fy) * 12 + (m - fm)) % every !== 0) return false;
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (r.monthly_by === "nth") return (r.nth?.length ? r.nth : [nthOf(first)]).some(([n, w]) => ymdDow(d) === w && (n === -1 ? day + 7 > dim : Math.ceil(day / 7) === n));
    return (r.monthdays?.length ? r.monthdays : [fd]).includes(day);
  }
  if ((y - fy) % every !== 0 || m !== fm) return false;
  if (fm === 2 && fd === 29 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) return day === 28;
  return day === fd;
}
function rpNthDate(r, first, n) {
  let last = first, k = 0;
  for (let i = 0, d = first; i < 40000 && k < n; i++, d = ymdAdd(d, 1)) if (rpHits(r, first, d)) { k++; last = d; }
  return last;
}
const rpKey = (r) => JSON.stringify(rpBody(r));
// 自订的说明：「每周的星期日」「每月第1个星期日」「每 2 个月的 6 日、20 日」
function rpSummary(r, date) {
  const n = r.every || 1, zh = lang === "zh", list = (a) => a.join(zh ? "、" : ", ");
  const pre = (unit) => (n === 1 ? t("rp_each_" + unit) : t("rp_every_n_" + unit, { n }));
  if (r.freq === "daily") return n === 1 ? t("rp_daily") : t("rp_every_n_day", { n });
  if (r.freq === "yearly") return n === 1 ? t("rp_yearly") : t("rp_every_n_year", { n });
  if (r.freq === "weekly") {
    const days = r.weekdays?.length ? r.weekdays : [ymdDow(date)];
    if (n === 1 && days.join() === "1,2,3,4,5") return t("rp_p_weekdays");
    return pre("week") + list(WD_ORDER.filter((i) => days.includes(i)).map(wdName));
  }
  if (r.monthly_by === "nth") {
    const pairs = r.nth?.length ? r.nth : [nthOf(date)];
    return pre("month") + list(pairs.map(([k, w]) => t("rp_nw", { n: nthName(k), w: wdName(w) })));
  }
  const days = r.monthdays?.length ? r.monthdays : [dayOf(date)];
  return pre("month") + list(days.map((d) => t("rp_md", { d })));
}
// 活动详情 / 表单那一行显示的字：常用的就用常用的名字，不然用自订的说明
function describeRepeat(r, date) {
  const x = rpFrom(r);
  const p = rpPresets(date).find((p) => p.r.freq && rpKey(p.r) === rpKey({ ...x, until: "" }));
  let s = p ? p.l : rpSummary(x, date);
  if (x.until) s += t("rp_till", { d: fmtDay(x.until, { year: "numeric", month: "short", day: "numeric" }) });
  return s;
}
// ---------------- 提醒（跟 TimeTree 一样：活动前几分钟 / 小时 / 天 / 周，可以几个）----------------
function remindText(f) {
  const r = f.reminders;
  if (r == null) return f.remind ? t("rm_legacy") : t("rm_none"); // 以前的活动：前一天 12:00
  if (!r.length) return t("rm_none");
  return r.map((x) => (x.n === 0 ? t(x.u === "day" || x.u === "week" ? "rm_same_day" : "rm_at_start") : t("rm_fmt", { n: x.n, u: t("rm_u_" + x.u) }))).join(lang === "zh" ? "、" : ", ");
}
// 时区：跟日历（预设）或选一个城市；改时区时，填的时间不变（例如 09:00 → 纽约 09:00）
function tzRowHtml(f) {
  const at = Date.parse(f.date + "T12:00:00Z");
  return `<button type="button" class="ef-row ef-pick" id="f-tz" aria-haspopup="dialog"><span class="ef-lbl"><span class="tz-globe" aria-hidden="true">🌐</span>${t("time_zone")}</span><span class="ef-pick-v">${esc(tzLabel(f.tz || tz(), at))}${ICON.chev}</span></button>`;
}
function openTzPicker(f) {
  let d = document.getElementById("tz-dlg");
  if (!d) { d = document.createElement("dialog"); d.id = "tz-dlg"; d.className = "confirm-dlg rp-dlg"; document.body.append(d); }
  const at = Date.parse(f.date + "T12:00:00Z"), cur = f.tz || tz();
  let all = []; try { all = Intl.supportedValuesOf("timeZone"); } catch {}
  const opt = (z) => `<button type="button" class="rm-opt tz-opt" data-tz="${esc(z)}" aria-pressed="${z === cur}"><span>${esc(tzCity(z))}</span><small>${esc(tzGmt(z, at))}</small></button>`;
  d.innerHTML = `<div class="dlg cf rp"><h2>${t("time_zone")}</h2>
    <input class="input" id="tz-q" type="search" placeholder="${t("search")}" autocomplete="off" aria-label="${t("search")}">
    <div class="rm-list tz-list" id="tz-list">${opt(tz())}${TZ_CITIES.map((c) => c[0]).filter((z) => z !== tz()).map(opt).join("")}</div>
    <div class="cf-btns"><button type="button" class="btn ghost" id="tz-x">${t("cancel")}</button></div></div>`;
  const list = $("#tz-list", d);
  $("#tz-q", d).oninput = (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!q) { list.innerHTML = opt(tz()) + TZ_CITIES.map((c) => c[0]).filter((z) => z !== tz()).map(opt).join(""); return; }
    const hit = (z) => z.toLowerCase().replace(/_/g, " ").includes(q) || tzCity(z).toLowerCase().includes(q) || TZ_CITIES.some((c) => c[0] === z && (c[1].includes(q) || c[2].toLowerCase().includes(q)));
    const zones = [...new Set([...TZ_CITIES.map((c) => c[0]), ...all])].filter(hit).slice(0, 40);
    list.innerHTML = zones.length ? zones.map(opt).join("") : `<p class="muted">${t("tz_none")}</p>`;
  };
  list.onclick = (e) => { const b = e.target.closest("[data-tz]"); if (!b) return; readForm(); f.tz = b.dataset.tz === tz() ? "" : b.dataset.tz; d.close(); drawForm(); scheduleDraft?.(); $("#f-tz")?.focus(); };
  $("#tz-x", d).onclick = () => d.close();
  d.onclick = (e) => { if (e.target === d) d.close(); };
  if (!d.open) d.showModal();
  $("#tz-q", d).focus();
}
function remindHtml(f) {
  return `<button type="button" class="ef-row ef-pick" id="f-rem" aria-haspopup="dialog"><span class="ef-lbl">${t("remind")}</span><span class="ef-pick-v">${esc(remindText(f))}${ICON.chev}</span></button>`;
}
// 先给常用的选项（可以勾几个），「自定义」才打开数字 + 单位
function remPresets(f) {
  return f.all_day ? [{ n: 0, u: "day" }, { n: 1, u: "day" }, { n: 2, u: "day" }, { n: 1, u: "week" }]
    : [{ n: 0, u: "min" }, { n: 5, u: "min" }, { n: 10, u: "min" }, { n: 15, u: "min" }, { n: 30, u: "min" }, { n: 1, u: "hour" }, { n: 1, u: "day" }];
}
function openRemindPicker(f) {
  let d = document.getElementById("rp-dlg");
  if (!d) { d = document.createElement("dialog"); d.id = "rp-dlg"; d.className = "confirm-dlg rp-dlg"; document.body.append(d); }
  const pre = remPresets(f), k = (r) => r.n + r.u;
  const cur = (f.reminders ?? (f.remind ? [{ n: 1, u: "day" }] : [])).map((r) => ({ ...r }));
  const on = new Set(cur.map(k)), extra = cur.filter((r) => !pre.some((p) => k(p) === k(r)));
  const lbl = (x) => (x.n === 0 ? t(x.u === "day" || x.u === "week" ? "rm_same_day" : "rm_at_start") : t("rm_fmt", { n: x.n, u: t("rm_u_" + x.u) }));
  d.innerHTML = `<div class="dlg cf rp"><h2>${t("remind")}</h2><div class="rm-list" role="group" aria-label="${t("remind")}">
      <label class="rm-opt"><input type="checkbox" id="rm-none" ${on.size ? "" : "checked"}><span>${t("rm_none")}</span></label>
      ${[...pre, ...extra].map((p) => `<label class="rm-opt"><input type="checkbox" data-rk="${k(p)}" ${on.has(k(p)) ? "checked" : ""}><span>${esc(lbl(p))}</span></label>`).join("")}
      <button type="button" class="rm-opt rm-custom" id="rm-custom">${t("rm_custom")}${ICON.chev}</button></div>
    <div class="cf-btns"><button type="button" class="btn ghost" id="rm-x">${t("cancel")}</button><button type="button" class="btn" id="rm-ok">${t("save")}</button></div></div>`;
  const boxes = [...d.querySelectorAll("[data-rk]")], none = $("#rm-none", d);
  none.onchange = () => { if (none.checked) boxes.forEach((b) => (b.checked = false)); else none.checked = !boxes.some((b) => b.checked); };
  boxes.forEach((b) => (b.onchange = () => { none.checked = !boxes.some((x) => x.checked); }));
  const all = [...pre, ...extra], pick = () => boxes.filter((b) => b.checked).map((b) => ({ ...all.find((p) => k(p) === b.dataset.rk) }));
  $("#rm-x", d).onclick = () => d.close();
  $("#rm-ok", d).onclick = () => { f.reminders = pick().slice(0, 5); d.close(); drawForm(); $("#f-rem")?.focus(); };
  $("#rm-custom", d).onclick = () => { f.reminders = pick(); openRemindCustom(f); };
  d.onclick = (e) => { if (e.target === d) d.close(); };
  if (!d.open) d.showModal();
  (boxes.find((b) => b.checked) || none).focus();
}
function openRemindCustom(f) {
  let d = document.getElementById("rp-dlg");
  if (!d) { d = document.createElement("dialog"); d.id = "rp-dlg"; d.className = "confirm-dlg rp-dlg"; document.body.append(d); }
  const units = ["min", "hour", "day", "week"]; // 全天活动也可以选分钟 / 小时（从那天 0:00 往前算）
  let rows = (f.reminders ?? (f.remind ? [{ n: 1, u: "day" }] : [])).map((r) => ({ ...r }));
  if (!rows.length) rows = [{ n: 1, u: f.all_day ? "day" : "hour" }];
  const draw = (focus) => {
    d.innerHTML = `<div class="dlg cf rp"><h2>${t("remind")}</h2><div class="rp-ed">
      <div class="rp-box">${rows.map((r, i) => `<div class="rm-row"><span class="ef-lbl">${t("rm_notif")}</span>
        <input class="input" type="number" min="0" max="99" inputmode="numeric" data-rn="${i}" value="${r.n}" aria-label="${t("rm_notif")} ${i + 1}">
        <select class="input" data-ru="${i}" aria-label="${t("rm_notif")} ${i + 1}">${[...new Set([...units, r.u])].map((u) => `<option value="${u}"${u === r.u ? " selected" : ""}>${t("rm_unit_" + u)}</option>`).join("")}</select>
        <button type="button" class="rp-rm" data-rx="${i}" aria-label="${t("delete")}">×</button></div>`).join("")}
        ${rows.length < 5 ? `<button type="button" class="rp-add" id="rm-add">＋ ${t("rm_add")}</button>` : ""}</div>
    </div><div class="cf-btns"><button type="button" class="btn ghost" id="rm-x">${t("cancel")}</button><button type="button" class="btn" id="rm-ok">${t("save")}</button></div></div>`;
    const read = () => d.querySelectorAll("[data-rn]").forEach((x) => { rows[Number(x.dataset.rn)].n = Math.max(0, Math.min(99, Math.round(Number(x.value)) || 0)); });
    d.querySelectorAll("[data-ru]").forEach((s) => (s.onchange = () => { read(); rows[Number(s.dataset.ru)].u = s.value; }));
    d.querySelectorAll("[data-rx]").forEach((b) => (b.onclick = () => { read(); rows.splice(Number(b.dataset.rx), 1); draw(rows.length < 5 ? "#rm-add" : "#rm-ok"); }));
    $("#rm-add", d)?.addEventListener("click", () => { read(); rows.push({ n: 1, u: "day" }); draw(`[data-rn="${rows.length - 1}"]`); });
    $("#rm-x", d).onclick = () => d.close();
    $("#rm-ok", d).onclick = () => {
      read();
      const seen = new Set(); f.reminders = rows.filter((r) => { const k = r.n + r.u; if (seen.has(k)) return false; seen.add(k); return true; });
      d.close(); drawForm(); $("#f-rem")?.focus();
    };
    (focus && d.querySelector(focus) || d.querySelector("[data-rn]") || $("#rm-add", d) || $("#rm-ok", d)).focus();
  };
  d.onclick = (e) => { if (e.target === d) d.close(); };
  draw();
  if (!d.open) d.showModal();
}

// 表单里：「开始 [日期] [时间]」「结束 [日期] [时间]」两行；点日期或时间打开选择框
// 值还是放在原本的 #f-date / #f-date2 / #f-st / #f-et（隐藏），保存和检查的程式不用改
function dtRowsHtml(f) {
  const d2 = f.date2 || f.date;
  const chip = (which, part, text, err, msg) => `<button type="button" class="dt-chip${part === "time" ? " dt-time" : ""}" data-dt="${which}" data-part="${part}" aria-haspopup="dialog" aria-label="${t(which)} ${esc(text)}"${msg ? ` aria-describedby="${msg}"` : ""}${err ? ' aria-invalid="true"' : ""}>${esc(text)}</button>`;
  return `<input type="hidden" id="f-date" value="${f.date}"><input type="hidden" id="f-date2" value="${d2}">
    ${f.all_day ? "" : `<input type="hidden" id="f-st" value="${f.st}"><input type="hidden" id="f-et" value="${f.et}">`}
    <div class="ef-row ef-dt"><span class="ef-lbl">${t("start")}</span><span class="dt-chips">${chip("start", "date", fmtDay(f.date))}${f.all_day ? "" : chip("start", "time", f.st)}</span></div>
    <div class="ef-row ef-dt"><span class="ef-lbl">${t("end")}</span><span class="dt-chips">${chip("end", "date", fmtDay(d2), f.errs?.date2, "m-date2")}${f.all_day ? "" : chip("end", "time", f.et || "—", f.errs?.et, "m-et")}</span></div>
    <p class="f-msg" id="m-date2" ${f.errs?.date2 ? "" : "hidden"}>${esc(f.errs?.date2 || "")}</p>
    ${f.all_day ? "" : `<p class="f-msg" id="m-et" ${f.errs?.et ? "" : "hidden"}>${esc(f.errs?.et || "")}</p>`}`;
}
// 日期 + 时间 → 分钟数（只用来比较和算长度，不管时区）
const dtMin = (ymd, hm) => Date.parse(ymd + "T00:00:00Z") / 60000 + (hm ? Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) : 0);
const dtFromMin = (m) => { const x = new Date(m * 60000).toISOString(); return { date: x.slice(0, 10), time: x.slice(11, 16) }; };
function openDtPicker(f, which, part) {
  readForm();
  let d = document.getElementById("dt-dlg");
  if (!d) { d = document.createElement("dialog"); d.id = "dt-dlg"; d.className = "confirm-dlg dt-dlg"; document.body.append(d); }
  const isStart = which === "start";
  const draft = { date: isStart ? f.date : (f.date2 || f.date), time: isStart ? f.st : (f.et || f.st || "10:00") };
  let mode = f.all_day ? "date" : part, view = draft.date.slice(0, 7);
  // 双击（同一个选项 0.45 秒内点两下）＝选好直接确定；点了会重画，所以不用浏览器的 dblclick
  let last = { k: "", t: 0 };
  const tap = (k) => { const n = Date.now(), prev = last; last = { k, t: n }; return n - prev.t < 450 ? prev.k : null; };
  const dows = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(loc(), { weekday: "narrow", timeZone: "UTC" }));
  const draw = (focus) => {
    const [vy, vm] = view.split("-").map(Number);
    const lead = (new Date(Date.UTC(vy, vm - 1, 1)).getUTCDay() + 6) % 7;
    const cells = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(vy, vm - 1, 1 - lead + i)).toISOString().slice(0, 10));
    const title = new Date(Date.UTC(vy, vm - 1, 15)).toLocaleDateString(loc(), { year: "numeric", month: "long", timeZone: "UTC" });
    const hh = draft.time.slice(0, 2), mm = draft.time.slice(3, 5);
    const mins = [...new Set(["00", "15", "30", "45", mm])].sort();
    const body = mode === "date"
      ? `<div class="dt-cal"><div class="dt-mh"><button type="button" class="dt-nav" data-nav="-1" aria-label="${t("dt_prev")}">‹</button><b>${esc(title)}</b><button type="button" class="dt-nav" data-nav="1" aria-label="${t("dt_next")}">›</button></div>
        <div class="dt-grid">${dows.map((w) => `<span class="dt-dow">${esc(w)}</span>`).join("")}${cells.map((c) => `<button type="button" class="dt-day${c.slice(0, 7) !== view ? " out" : ""}" data-day="${c}" aria-pressed="${c === draft.date}" aria-label="${esc(fmtDay(c, { year: "numeric", month: "long", day: "numeric", weekday: "long" }))}">${Number(c.slice(8))}</button>`).join("")}</div></div>`
      : `<div class="dt-clock"><div class="dt-col"><span class="dt-ch">${t("dt_hour")}</span><div class="dt-list">${Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0")).map((h) => `<button type="button" class="dt-opt" data-h="${h}" aria-pressed="${h === hh}">${h}</button>`).join("")}</div></div>
        <div class="dt-col"><span class="dt-ch">${t("dt_min")}</span><div class="dt-list">${mins.map((m) => `<button type="button" class="dt-opt" data-m="${m}" aria-pressed="${m === mm}">${m}</button>`).join("")}</div></div></div>`;
    d.innerHTML = `<div class="dlg cf dt"><h2>${t(isStart ? "dt_pick_start" : "dt_pick_end")}</h2>
      <div class="ef-row ef-dt"><span class="ef-lbl">${t(which)}</span><span class="dt-chips"><button type="button" class="dt-chip" data-mode="date" aria-pressed="${mode === "date"}">${esc(fmtDay(draft.date))}</button>${f.all_day ? "" : `<button type="button" class="dt-chip dt-time" data-mode="time" aria-pressed="${mode === "time"}">${draft.time}</button>`}</span></div>
      ${body}
      <div class="cf-btns"><button type="button" class="btn ghost" id="dt-x">${t("cancel")}</button><button type="button" class="btn" id="dt-ok">${t("dt_ok")}</button></div></div>`;
    d.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { mode = b.dataset.mode; if (mode === "date") view = draft.date.slice(0, 7); draw(`[data-mode="${mode}"]`); }));
    d.querySelectorAll("[data-nav]").forEach((b) => (b.onclick = () => { const x = new Date(Date.UTC(vy, vm - 1 + Number(b.dataset.nav), 1)); view = x.toISOString().slice(0, 7); draw(`[data-nav="${b.dataset.nav}"]`); }));
    const ok = () => $("#dt-ok", d)?.click();
    d.querySelectorAll("[data-day]").forEach((b) => (b.onclick = () => { const p = tap("d" + b.dataset.day); draft.date = b.dataset.day; if (p === "d" + b.dataset.day) return ok(); view = draft.date.slice(0, 7); if (!f.all_day) { mode = "time"; draw(`[data-h="${draft.time.slice(0, 2)}"]`); } else draw(`[data-day="${draft.date}"]`); }));
    // 双击日期时，第二下会落在刚换出来的小时上 → 当成双击日期，确定，不改时间
    d.querySelectorAll("[data-h]").forEach((b) => (b.onclick = () => { const p = tap("h" + b.dataset.h); if (p?.startsWith("d")) return ok(); draft.time = b.dataset.h + draft.time.slice(2); if (p === "h" + b.dataset.h) return ok(); draw(`[data-h="${b.dataset.h}"]`); }));
    d.querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => { const p = tap("m" + b.dataset.m); draft.time = draft.time.slice(0, 3) + b.dataset.m; if (p === "m" + b.dataset.m) return ok(); draw(`[data-m="${b.dataset.m}"]`); }));
    $("#dt-x", d).onclick = () => d.close();
    $("#dt-ok", d).onclick = () => { applyDt(f, which, draft); d.close(); drawForm(); $(`[data-dt="${which}"][data-part="${part}"]`)?.focus(); };
    const on = (focus && d.querySelector(focus)) || d.querySelector('.dt-opt[aria-pressed="true"], .dt-day[aria-pressed="true"]');
    on?.focus(); on?.scrollIntoView?.({ block: "center" });
  };
  d.onclick = (e) => { if (e.target === d) d.close(); };
  draw();
  d.showModal();
}
// 确定：改开始 → 结束跟着移（长度不变）；改结束 → 早过开始就改成开始后 1 小时（全天：同一天）
function applyDt(f, which, v) {
  const d2 = f.date2 || f.date;
  if (which === "start") {
    if (f.all_day) { const span = Math.max(0, dtMin(d2) - dtMin(f.date)); f.date = v.date; f.date2 = dtFromMin(dtMin(v.date) + span).date; return; }
    const span = f.et ? dtMin(d2, f.et) - dtMin(f.date, f.st) : null;
    f.date = v.date; f.st = v.time;
    if (span == null) f.date2 = v.date;
    else { const e = dtFromMin(dtMin(v.date, v.time) + Math.max(span, 60)); f.date2 = e.date; f.et = e.time; }
  } else if (f.all_day) {
    f.date2 = v.date < f.date ? f.date : v.date;
  } else if (dtMin(v.date, v.time) > dtMin(f.date, f.st)) { f.date2 = v.date; f.et = v.time; }
  else { const e = dtFromMin(dtMin(f.date, f.st) + 60); f.date2 = e.date; f.et = e.time; }
  if (f.errs) { f.errs.date2 = ""; f.errs.et = ""; }
}

// 表单里：「重复　每周的星期四 ›」一行，点了打开选单
function repeatHtml(f) {
  const r = f.repeat || (f.repeat = rpBlank());
  return `<button type="button" class="ef-row ef-pick" id="f-rep" aria-haspopup="dialog"><span class="ef-lbl">${t("repeat")}</span><span class="ef-pick-v">${esc(r.freq ? describeRepeat(rpBody(r), f.date) : t("rp_none"))}${ICON.chev}</span></button>
    <p class="f-msg" id="m-until" ${f.errs?.until ? "" : "hidden"}>${esc(f.errs?.until || "")}</p>`;
}
// 选单：TimeTree 的常用选项 + 自订
function openRepeatPicker(f) {
  let d = document.getElementById("rp-dlg");
  if (!d) { d = document.createElement("dialog"); d.id = "rp-dlg"; d.className = "confirm-dlg rp-dlg"; document.body.append(d); }
  const presets = rpPresets(f.date);
  const now = rpNormalize(f.repeat, f.date);
  const cur = now.until ? null : presets.find((p) => (p.r.freq ? rpKey(p.r) === rpKey(now) : !now.freq));
  const apply = (r) => { f.repeat = rpNormalize(r, f.date); f.errs.until = ""; d.close(); drawForm(); $("#f-rep")?.focus(); };
  const list = () => {
    d.innerHTML = `<div class="dlg cf rp"><h2>${t("repeat")}</h2><div class="rp-list" role="radiogroup" aria-label="${t("repeat")}">
      ${presets.map((p, i) => `<button type="button" class="rp-opt" role="radio" aria-checked="${p === cur}" data-p="${i}"><span>${esc(p.l)}</span><i class="rp-dot" aria-hidden="true"></i></button>`).join("")}
      <button type="button" class="rp-opt" role="radio" aria-checked="${!cur}" id="rp-custom"><span>${t("rp_custom")}${!cur ? `<small>${esc(describeRepeat(rpBody(now), f.date))}</small>` : ""}</span>${ICON.chev}</button>
    </div><div class="cf-btns one"><button type="button" class="btn ghost" id="rp-x">${t("cancel")}</button></div></div>`;
    d.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => apply(presets[Number(b.dataset.p)].r)));
    $("#rp-custom", d).onclick = () => editor(custom());
    $("#rp-x", d).onclick = () => d.close();
    (d.querySelector('[aria-checked="true"]') || d.querySelector(".rp-opt")).focus();
  };
  // 自订：频率、间隔、指定日子、结束重复（跟 TimeTree 的「Custom」一样）
  const custom = () => {
    const c = rpNormalize(f.repeat.freq ? f.repeat : { ...rpBlank(), freq: "weekly" }, f.date);
    if (!c.weekdays.length) c.weekdays = [ymdDow(f.date)];
    if (!c.monthdays.length) c.monthdays = [dayOf(f.date)];
    if (!c.nth.length) c.nth = [nthOf(f.date)];
    return c;
  };
  const editor = (c, focus) => {
    const opt = (v, l, x) => `<option value="${v}"${String(x) === String(v) ? " selected" : ""}>${esc(l)}</option>`;
    c.end ||= c.until ? "date" : "never"; c.count ||= 10;
    let spec = "";
    // 每周：选星期一 … 日（可以几天）
    if (c.freq === "weekly") spec = `<div class="rp-wd" role="group" aria-label="${t("rp_on")}">${WD_ORDER.map((i) => `<button type="button" data-wd="${i}" aria-pressed="${c.weekdays.includes(i)}" aria-label="${esc(wdName(i))}">${esc(fmtDay(ymdAdd("2026-12-13", i), { weekday: lang === "zh" ? "narrow" : "short" }))}</button>`).join("")}</div>`;
    if (c.freq === "monthly") {
      spec = `<div class="rp-box"><div class="ef-row"><label for="rp-pat">${t("rp_pattern")}</label><select class="input" id="rp-pat">${opt("date", t("rp_pat_date"), c.monthly_by)}${opt("nth", t("rp_pat_nth"), c.monthly_by)}</select></div></div>`;
      spec += c.monthly_by === "nth"
        ? `<div class="rp-box">${c.nth.map(([k, w], i) => `<div class="rp-nth"><select class="input" data-nk="${i}" aria-label="${t("rp_pat_nth")}">${NTHS.map((x) => opt(x, nthName(x), k)).join("")}</select><select class="input" data-nw="${i}" aria-label="${t("rp_on")}">${WD_ORDER.map((x) => opt(x, wdName(x), w)).join("")}</select>${c.nth.length > 1 ? `<button type="button" class="rp-rm" data-nrm="${i}" aria-label="${t("delete")}">×</button>` : ""}</div>`).join("")}
            <button type="button" class="rp-add" id="rp-add">＋ ${t("rp_add")}</button></div>`
        : `<div class="rp-days" role="group" aria-label="${t("rp_pat_date")}">${Array.from({ length: 31 }, (_, i) => i + 1).map((x) => `<button type="button" data-md="${x}" aria-pressed="${c.monthdays.includes(x)}">${x}</button>`).join("")}</div>`;
    }
    const end = (v, label, extra) => `<label class="rp-endo"><input type="radio" name="rp-end" value="${v}"${c.end === v ? " checked" : ""}><span>${label}</span>${extra || ""}</label>`;
    d.innerHTML = `<div class="dlg cf rp"><h2>${t("rp_custom")}</h2><div class="rp-ed">
      <div class="rp-box"><div class="ef-row"><label for="rp-n">${t("rp_cycle")}</label><span class="ef-rp-n"><span>${t("rp_each")}</span><input class="input" type="number" id="rp-n" min="1" max="99" inputmode="numeric" value="${esc(c.every)}"><select class="input" id="rp-f" aria-label="${t("rp_cycle")}">${RP_FREQS.map((x) => opt(x, t("rp_u_" + x), c.freq)).join("")}</select></span></div></div>
      ${spec}
      <p class="rp-sum">${esc(rpSummary(c, f.date))}</p>
      <h3 class="rp-h">${t("rp_end_h")}</h3><div class="rp-box rp-end" role="radiogroup" aria-label="${t("rp_end_h")}">
        ${end("never", t("rp_end_never"))}
        ${end("date", t("rp_end_date"), `<input class="input" type="date" id="rp-until" min="${esc(f.date)}" value="${esc(c.until || ymdAdd(f.date, 90))}" aria-label="${t("rp_end_date")}" aria-describedby="rp-err"${c.end === "date" ? "" : " disabled"}>`)}
        ${end("count", t("rp_end_count_a"), `<input class="input" type="number" id="rp-cnt" min="1" max="999" inputmode="numeric" value="${esc(c.count)}" aria-label="${t("rp_end_count_b")}"${c.end === "count" ? "" : " disabled"}><span>${t("rp_end_count_b")}</span>`)}
      </div>
      <p class="f-msg" id="rp-err" hidden></p>
    </div><div class="cf-btns"><button type="button" class="btn ghost" id="rp-back">${t("cancel")}</button><button type="button" class="btn" id="rp-ok">${t("save")}</button></div></div>`;
    const read = () => {
      c.every = Math.max(1, Math.min(99, Math.round(Number($("#rp-n", d).value)) || 1));
      c.count = Math.max(1, Math.min(999, Math.round(Number($("#rp-cnt", d).value)) || 1));
      if (c.end === "date") c.until = $("#rp-until", d).value || c.until;
    };
    const redraw = (sel) => { read(); editor(c, sel); };
    $("#rp-n", d).oninput = () => { read(); $(".rp-sum", d).textContent = rpSummary(c, f.date); };
    $("#rp-f", d).onchange = (e) => { c.freq = e.target.value; redraw("#rp-f"); };
    $("#rp-pat", d)?.addEventListener("change", (e) => { c.monthly_by = e.target.value; redraw("#rp-pat"); });
    d.querySelectorAll("[data-wd]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.wd), next = c.weekdays.includes(i) ? c.weekdays.filter((x) => x !== i) : [...c.weekdays, i];
      if (next.length) c.weekdays = next; // 至少留一天
      redraw(`[data-wd="${i}"]`);
    }));
    d.querySelectorAll("[data-md]").forEach((b) => (b.onclick = () => {
      const x = Number(b.dataset.md), next = c.monthdays.includes(x) ? c.monthdays.filter((y) => y !== x) : [...c.monthdays, x];
      if (next.length) c.monthdays = next.sort((a, b2) => a - b2);
      redraw(`[data-md="${x}"]`);
    }));
    d.querySelectorAll("[data-nk]").forEach((s2) => (s2.onchange = () => { c.nth[Number(s2.dataset.nk)][0] = Number(s2.value); redraw(`[data-nk="${s2.dataset.nk}"]`); }));
    d.querySelectorAll("[data-nw]").forEach((s2) => (s2.onchange = () => { c.nth[Number(s2.dataset.nw)][1] = Number(s2.value); redraw(`[data-nw="${s2.dataset.nw}"]`); }));
    d.querySelectorAll("[data-nrm]").forEach((b) => (b.onclick = () => { c.nth.splice(Number(b.dataset.nrm), 1); redraw("#rp-add"); }));
    $("#rp-add", d)?.addEventListener("click", () => { c.nth.push([...nthOf(f.date)]); redraw("#rp-add"); });
    d.querySelectorAll('[name="rp-end"]').forEach((r) => (r.onchange = () => { read(); c.end = r.value; if (c.end === "date") c.until ||= ymdAdd(f.date, 90); editor(c, c.end === "date" ? "#rp-until" : c.end === "count" ? "#rp-cnt" : `[value="never"]`); }));
    $("#rp-back", d).onclick = list;
    $("#rp-ok", d).onclick = () => {
      read();
      if (c.end === "never") c.until = "";
      if (c.end === "count") c.until = rpNthDate(c, f.date, c.count); // 重复 N 次 = 第 N 次那天结束
      if (c.until && c.until < f.date) { const m = $("#rp-err", d); m.textContent = t("rp_until_bad"); m.hidden = false; $("#rp-until", d)?.setAttribute("aria-invalid", "true"); $("#rp-until", d)?.focus(); return; }
      const { end: _e, count: _c, ...r } = c;
      apply(r);
    };
    (focus && d.querySelector(focus) || $("#rp-n", d)).focus();
  };
  d.onclick = (e) => { if (e.target === d) d.close(); };
  list();
  d.showModal();
}

function drawForm() {
  const f = form;
  showDlg("#dlg", `<form class="dlg ef" id="ev-form" novalidate>
    <div class="dlg-head"><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button><h2>${f.id ? t("edit_event") : t("new_event")}</h2><button type="submit" class="btn ef-save-top">${t("save")}</button></div>
    <div class="dlg-body">
      <section class="ef-sec ef-top">
        <input class="ef-title" id="f-title" maxlength="300" value="${esc(f.title)}" placeholder="${t("add_title")}" aria-label="${t("title")}" aria-describedby="m-title" autocomplete="off" enterkeyhint="done" ${f.errs?.title ? 'aria-invalid="true"' : ""}>
        <p class="f-msg" id="m-title" ${f.errs?.title ? "" : "hidden"}>${esc(f.errs?.title || "")}</p>
        <div class="ef-tpls" role="group" aria-label="${t("template")}">${(state.config.templates || []).map((x) => `<button type="button" class="ef-tpl" data-tpl="${x.id}" aria-pressed="${f.template_id === x.id}">${esc(tplName(x))}</button>`).join("")}</div>
        ${tickHtml(f)}${extraHtml(f)}
        <p class="f-msg" id="m-tpl" ${f.errs?.tpl ? "" : "hidden"}>${esc(f.errs?.tpl || "")}</p>
      <p class="ef-saved" id="f-saved" aria-live="polite">${f.restored ? `${t("draft_restored")} <button type="button" class="linkish" id="f-discard">${t("discard_draft")}</button>` : f.draftSaved ? `✓ ${t("draft_saved")}` : ""}</p>
      </section>
      <section class="ef-sec ef-time"><span class="ef-ico" aria-hidden="true">${ICON.clock}</span><div class="ef-main">
        <span class="ef-cap">${t("time")}</span>
        <label class="ef-switch"><span>${t("all_day")}</span><input type="checkbox" id="f-allday" ${f.all_day ? "checked" : ""}><i aria-hidden="true"></i></label>
        ${dtRowsHtml(f)}
        ${f.all_day ? "" : tzRowHtml(f)}
        ${repeatHtml(f)}
        ${remindHtml(f)}
      </div></section>
      <section class="ef-sec ef-label"><span class="ef-ico" aria-hidden="true">${ICON.rates}</span><div class="ef-main" id="tpl-box">
        <span class="ef-cap">${t("label")}</span>${efLabels(f, true)}
      </div></section>
      <section class="ef-sec ef-note"><span class="ef-ico" aria-hidden="true">${ICON.note}</span><div class="ef-main">
        <span class="ef-cap">${t("notes")}</span>
        <textarea class="input ef-notes" id="f-notes" maxlength="5000" placeholder="${t("notes")}" aria-label="${t("notes")}">${esc(f.notes)}</textarea>
        <input class="input ef-url" id="f-url" maxlength="1000" value="${esc(f.url || "")}" placeholder="${t("url_ph")}" aria-label="${t("url")}" inputmode="url" autocomplete="off">
      </div></section>
      ${canEdit() ? `<section class="ef-sec ef-posts"><span class="ef-ico" aria-hidden="true">${ICON.img}</span><div class="ef-main">
        <span class="ef-cap">${t("photos_comments")}</span>
        ${(f.posts || []).map((p, i) => `<div class="ef-q"><div class="ef-q-body">${p.text ? `<p class="raw">${esc(p.text)}</p>` : ""}${p.files.length ? `<div class="thumbs">${p.files.map((x) => `<img src="${x.url}" alt="">`).join("")}</div>` : ""}</div><button type="button" class="ef-q-x" data-rmpost="${i}" aria-label="${t("delete")}">✕</button></div>`).join("")}
        <textarea class="input" id="f-ptext" maxlength="2000" placeholder="${t("post_ph")}" style="min-height:58px">${esc(f.ptext || "")}</textarea>
        <div class="thumbs" id="f-pthumbs">${(f.pfiles || []).map((x) => `<img src="${x.url}" alt="">`).join("")}</div>
        <div class="row" style="justify-content:space-between"><label class="btn ghost sm" style="cursor:pointer">${ICON.img}${t("photos")}<input type="file" id="f-pfiles" accept="image/*" multiple hidden></label><button type="button" class="btn sm" id="f-padd">${t("post")}</button></div>
        <p class="err" id="m-post" role="alert" hidden></p>
      </div></section>` : ""}
      <p class="err" id="f-err"></p>
    </div>
    <div class="dlg-foot"><button type="button" class="btn ghost" data-close>${t("cancel")}</button><button type="submit" class="btn">${t("save")}</button></div></form>`,
  (d) => {
    const fm = $("#ev-form", d);
    // 草稿：打字 / 改了东西 → 1 秒后存
    fm.addEventListener("input", scheduleDraft);
    fm.addEventListener("change", scheduleDraft);
    $("#f-discard", d)?.addEventListener("click", () => { store.set(draftKey(f), null); Object.assign(f, JSON.parse(f.base)); f.restored = false; f.draftSaved = false; f.errs = {}; drawForm(); });
    // 实时检查：离开输入框时检查，改对了马上消失
    const tIn = $("#f-title", d), tMsg = $("#m-title", d);
    // 只有打过字才在离开时检查：不然点模板时提示跳出来，把按钮推走，点不到
    tIn.addEventListener("blur", () => { if (!tIn.dataset.typed && !f.errs.title) return; f.errs.title =tIn.value.trim() ? "" : t("need_title"); fieldMsg(tIn, tMsg, f.errs.title); });
    tIn.addEventListener("input", () => { tIn.dataset.typed = "1"; if (f.errs.title && tIn.value.trim()) { f.errs.title = ""; fieldMsg(tIn, tMsg, ""); } });
    const chkTime = () => { const st = $("#f-st", d)?.value, et = $("#f-et", d)?.value; f.errs.et = st && et && et <= st ? t("end_after_start") : ""; fieldMsg($("#f-et", d), $("#m-et", d), f.errs.et); };
    $("#f-et", d)?.addEventListener("blur", chkTime);
    $("#f-et", d)?.addEventListener("input", () => { if (f.errs.et) chkTime(); });
    $("#f-st", d)?.addEventListener("input", () => { if (f.errs.et) chkTime(); });
    fm.addEventListener("click", (e) => {
      if (e.target.closest("#f-padd")) { readForm(); queuePost(f); return drawForm(); }
      if (e.target.closest("#f-pclear")) { readForm(); f.ptext = ""; f.pfiles = []; return drawForm(); }
      const rm = e.target.closest("[data-rmpost]");
      if (rm) { readForm(); confirmBox({ title: t("cf_rm_post"), ok: t("delete") }).then((y) => { if (y) { f.posts.splice(Number(rm.dataset.rmpost), 1); drawForm(); } }); return; }
      const rf = e.target.closest("[data-rmfile]"); if (rf) { readForm(); f.newFiles.splice(Number(rf.dataset.rmfile), 1); return drawForm(); }
      const x = e.target.closest("[data-tpl],[data-tick],[data-xb],[data-lab],#add-lab"); if (!x) return;
      readForm();
      if (x.id === "add-lab") return openLabelDlg((l) => { if (l) form.label_id = l.id; drawForm(); });
      if (x.dataset.tpl || x.dataset.lab) f.errs.tpl = "";
      if (x.dataset.tpl) { if (f.template_id === x.dataset.tpl) { f.template_id = ""; f.brand = ""; f.soft = ""; f.sales_type = ""; } else f.template_id = x.dataset.tpl; }
      if (x.dataset.xb) { f.extra = { ...(f.extra || {}), [x.dataset.xb]: f.extra?.[x.dataset.xb] === x.dataset.v ? "" : x.dataset.v }; f.miss?.delete("x:" + x.dataset.xb); }
      if (x.dataset.tick) { f[x.dataset.tick] = x.dataset.v; f.miss?.delete(x.dataset.tick); }
      if (x.dataset.lab) pickLabel(f, x);
      drawForm();
    });
    $("#f-allday", d).onchange = () => { readForm(); drawForm(); };
    $("#f-rep", d).onclick = () => { readForm(); openRepeatPicker(f); };
    $("#f-rem", d).onclick = () => { readForm(); openRemindPicker(f); };
    $("#f-tz", d)?.addEventListener("click", () => { readForm(); openTzPicker(f); });
    if ($("#f-files", d)) $("#f-files", d).onchange = (ev) => {
      readForm();
      const files = [...ev.target.files];
      if (files.some((x) => x.size > 10 * 1024 * 1024)) { $("#f-err").textContent = t("file_big"); chime("bad"); }
      f.newFiles = [...(f.newFiles || []), ...files.filter((x) => x.size <= 10 * 1024 * 1024)].slice(0, 10);
      drawForm();
    };
    // 改了日期：每周只选了原本那一天 → 跟着新日期
    // 改了开始日期：结束日期跟着移（天数不变）
    d.querySelectorAll("[data-dt]").forEach((b) => (b.onclick = () => openDtPicker(f, b.dataset.dt, b.dataset.part)));
    let prevDate = f.date;
    $("#f-date", d).addEventListener("change", () => {
      const span = Math.round((Date.parse(f.date2 || prevDate) - Date.parse(prevDate)) / 86400000);
      readForm(); f.date2 = ymdAdd(f.date, Math.max(0, span)); prevDate = f.date; drawForm();
    });
    $("#f-pfiles", d)?.addEventListener("change", (ev) => {
      f.pfiles = [...(f.pfiles || []), ...[...ev.target.files].map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, 10);
      $("#f-pthumbs", d).innerHTML = f.pfiles.map((x) => `<img src="${x.url}" alt="">`).join("");
    });
    fm.addEventListener("submit", (e) => { e.preventDefault(); saveForm(); });
  });
  if (!f.title && !PHONE() && !f.drawn) setTimeout(() => $("#f-title")?.focus(), 30); // 电脑：直接打标题；手机不自动跳键盘
  f.drawn = true;
  if (f.base) scheduleDraft();
}
// 表单里的「照片和留言」：先放在清单里，按保存后才一笔一笔发到活动
function queuePost(f) {
  const text = (f.ptext || "").trim(), files = f.pfiles || [];
  if (!text && !files.length) return false;
  (f.posts ||= []).push({ text, files }); f.ptext = ""; f.pfiles = [];
  return true;
}
function readForm() {
  const f = form;
  f.title = $("#f-title").value; f.all_day = $("#f-allday").checked; f.date = $("#f-date").value || f.date;
  f.date2 = $("#f-date2")?.value || f.date2 || f.date;
  if ($("#f-st")) { f.st = $("#f-st").value || f.st; f.et = $("#f-et").value; }
  f.notes = $("#f-notes").value;
  // 地点、网址、档案已不在表单里：保留活动原本的值
  if ($("#f-loc")) f.location = $("#f-loc").value;
  if ($("#f-url")) f.url = $("#f-url").value;
  if ($("#f-ptext")) f.ptext = $("#f-ptext").value;
  if ($("#f-person")) f.person_id = $("#f-person").value;
  $$("#ev-form [data-x]").forEach((i) => { f.extra = { ...(f.extra || {}), [i.dataset.x]: i.value.trim() }; });
}
// 填了 / 改了东西才按取消：先问清楚；选「放弃」→ 草稿也清掉
function formDirty() {
  if (!form || !document.getElementById("ev-form") || form.saving) return false;
  readForm();
  return draftSnap(form) !== form.base || (form.posts || []).length > 0;
}
async function confirmDiscard() {
  if (!formDirty()) return true;
  const edit = !!form.id;
  const ok = await confirmBox({ title: t(edit ? "cf_discard_edit" : "cf_discard_new"), text: t(edit ? "cf_discard_edit_t" : "cf_discard_new_t"), ok: t("cf_discard_ok"), no: t("keep_editing") });
  if (ok) { store.set(draftKey(form), null); form.discarded = true; }
  return ok;
}
// 留言 / 照片写了但还没按「发送」：不让保存或关掉，提醒先按发送（或清除）
function unsentPost() {
  if (!form || !document.getElementById("ev-form")) return false;
  const tx = ($("#f-ptext")?.value || "").trim(), n = (form.pfiles || []).length;
  if (!tx && !n) return false;
  const m = $("#m-post"), b = $("#f-padd");
  if (m) { m.innerHTML = `${esc(t("send_first"))} <button type="button" class="link-btn" id="f-pclear">${esc(t("clear_post"))}</button>`; m.hidden = false; }
  b?.classList.remove("need-send"); void b?.offsetWidth; b?.classList.add("need-send");
  chime("bad"); focusFirst(b);
  return true;
}
async function saveForm() {
  const f = form;
  if (f.saving) return; // 同一个请求不发两次
  if (f.uid !== SESSION.uid) return freezeTab();
  readForm();
  if (unsentPost()) return;
  const err = (m) => { $("#f-err").textContent = m; chime("bad"); };
  $("#f-err").textContent = "";
  // 检查：错误放在那一格下面，跳到第一个错的地方（填好的都保留）
  f.errs = {
    title: f.title.trim() ? "" : t("need_title"),
    tpl: f.template_id || f.id ? "" : t("need_tpl"),
    date2: f.date2 < f.date ? t("end_after_start") : "",
    et: !f.all_day && f.st && f.et && f.date2 === f.date && f.et <= f.st ? t("end_after_start") : "",
    until: f.repeat?.freq && f.repeat.until && f.repeat.until < f.date ? t("rp_until_bad") : "",
  };
  const kind = tplOf(f.template_id)?.kind;
  const need = (kind === "photo" || kind === "sales" ? ["brand", kind === "photo" ? "soft" : "sales_type", "person_id"].filter((k) => !f[k]) : [])
    .concat(xFields(f).filter((x) => x.required && !String(f.extra?.[x.id] ?? "").trim()).map((x) => "x:" + x.id));
  f.miss = need.length ? new Set(need) : f.miss;
  if (f.errs.title || f.errs.tpl || f.errs.date2 || f.errs.et || f.errs.until || need.length) {
    drawForm(); chime("bad");
    const first = f.errs.title ? $("#f-title") : f.errs.tpl ? $(".ef-tpl") : f.errs.date2 ? $('[data-dt="end"][data-part="date"]') : f.errs.et ? $('[data-dt="end"][data-part="time"]') : f.errs.until ? $("#f-rep") : $("#ev-form .tick-f.miss button, #ev-form .tick-f.miss select, #ev-form .tick-f.miss input");
    if (!f.errs.title && !f.errs.tpl && !f.errs.date2 && !f.errs.et && !f.errs.until) $("#f-err").textContent = t("need_ticks");
    focusFirst(first);
    return;
  }
  // 重复活动：问要改哪些（改了重复设定 → 只能「这个和以后的」；改了日期 → 不能「全部」）
  const rpNow = rpBody(f.repeat), rpChanged = JSON.stringify(rpNow) !== f.rp0;
  let scope = null;
  if (f.id && f.inSeries) {
    f.saving = true; // 问的时候不要再按一次保存
    scope = await scopeBox({ title: t("sc_edit"), options: rpChanged ? ["following"] : f.date !== f.date0 ? ["one", "following"] : ["one", "following", "all"], ok: t("save") });
    f.saving = false;
    if (!scope) return;
  }
  f.saving = true;
  const btns = $$("#ev-form [type=submit]");
  setBusy(btns, true);
  const body = {
    title: f.title.trim(), all_day: f.all_day, notes: f.notes,
    start: wallToIso(f.date, f.all_day ? "00:00" : f.st, !f.all_day && f.tz),
    // 全天：跨几天 → 最后一天 23:59；有时间：结束日期 + 结束时间（用活动的时区）
    end: f.all_day ? (f.date2 > f.date ? wallToIso(f.date2, "23:59") : null) : f.et ? wallToIso(f.date2 || f.date, f.et, f.tz) : null,
    time_zone: f.all_day ? null : f.tz || null,
    template_id: f.template_id, brand: f.brand || null, soft: f.soft || null, sales_type: f.sales_type || null, label_id: f.label_id || null,
    person_id: f.person_id ? Number(f.person_id) : null,
    extra: Object.fromEntries(xFields(f).map((x) => [x.id, String(f.extra?.[x.id] ?? "").trim()]).filter(([, v]) => v)),
    ...((f.id ? rpChanged : rpNow) ? { repeat: rpNow } : {}), ...(scope ? { scope } : {}),
    location: f.location.trim(), url: f.url.trim(),
    ...(!f.id || JSON.stringify(f.reminders) !== f.rem0 ? { reminders: f.reminders ?? [] } : {}),
  };
  try {
    const saved = await api(f.id ? `/api/events/${f.id}` : "/api/events", { method: f.id ? "PATCH" : "POST", body, cal: f.cal });
    queuePost(f); // 打了字 / 选了照片但没按「加入」的，也一起发
    for (const p of f.posts || []) {
      try {
        const fd = new FormData(); fd.append("text", p.text);
        for (const x of p.files) fd.append("photos", await shrink(x.file), "photo.jpg");
        await api(`/api/events/${saved.id}/posts`, { method: "POST", body: fd, cal: f.cal });
      } catch (er) { fail(er); }
    }
    f.posts = [];
    // 附加文件：活动存好之后再上传
    if (f.newFiles?.length) {
      try { const fd = new FormData(); for (const x of f.newFiles) fd.append("files", x, x.name); await api(`/api/events/${saved.id}/files`, { method: "POST", body: fd, cal: f.cal }); }
      catch (er) { fail(er); }
      f.newFiles = [];
    }
    store.set(draftKey(f), null); f.base = draftSnap(f); // 保存成功 → 草稿清掉
    const back = dlgBack; if (f.id) dlgBack = null; // 改完会回到详情页，返回清单留到关掉详情时
    form = null;
    $("#dlg").close();
    if (f.id) { toast(t("saved")); chime("ok"); } else celebrate();
    state.sel = f.date; state.cursor = f.date.slice(0, 7);
    if (state.page === "calendar") renderCalendar();
    if (f.id) { await openDetail(saved.id); dlgBack = back; if (back) drawDetail(); } // 重画一次，详情才有「返回」
  } catch (e) { err(e.message); }
  finally { f.saving = false; if (document.contains(btns[0])) setBusy(btns, false); }
}

// ---------------- 新增标签（「+」） ----------------
function openLabelDlg(done, edit = null) {
  const l = { name: edit?.name || "", color: edit?.color || "5", template_id: edit?.template_id || "" };
  const draw = () => showDlg("#dlg2", `<form class="dlg" id="lab-form" novalidate>
    <div class="dlg-head"><h2>${edit ? t("edit") : t("new_label")}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">
      ${edit ? "" : `<div class="field"><label class="lbl" for="l-name">${t("label_name")}</label><input class="input" id="l-name" maxlength="30" value="${esc(l.name)}" placeholder="${esc(l.color === "0" ? "Default" : state.config.labels[l.color]?.name || "")}" autocomplete="off"></div>`}
      <div class="field"><span class="lbl">${t("colour")}</span><div class="swatches">${["11", "4", "6", "5", "2", "10", "7", "9", "1", "3", "8"].concat(Number(l.color) > 11 ? [l.color] : []).map((c) => `<button type="button" class="sw" style="--c:${esc(labelHex(c))}" data-c="${c}" aria-pressed="${c === l.color}" aria-label="${esc(state.config.labels[c].name)}" title="${esc(state.config.labels[c].name)}"></button>`).join("")}</div>
        <button type="button" class="sw-def" data-c="0" aria-pressed="${l.color === "0"}"><span class="sw-def-dot" style="--c:${DEFAULT_HEX}">${l.color === "0" ? "✓" : ""}</span>Default</button></div>
      <p class="err" id="l-err"></p>
    </div>
    <div class="dlg-foot">${edit ? `<button type="button" class="btn danger" id="l-del">${t("delete")}</button><span class="spacer"></span>` : ""}<button type="button" class="btn ghost" data-close>${t("cancel")}</button><button type="submit" class="btn">${t("save")}</button></div></form>`,
  (d) => {
    const fm = $("#lab-form", d);
    $("#l-name", d)?.addEventListener("input", (e) => { l.name = e.target.value; });
    fm.addEventListener("click", (e) => {
      const x = e.target.closest("[data-c],[data-t]"); if (!x) return;
      if (x.dataset.c) l.color = x.dataset.c; else l.template_id = x.dataset.t;
      draw();
    });
    $("#l-del", d)?.addEventListener("click", async () => {
      if (!(await confirmBox({ title: t("cf_label", { n: edit.name }), text: t("cf_label_t"), ok: t("delete") }))) return;
      try { const r = await api("/api/label-list", { method: "PUT", body: { labels: state.config.labelList.filter((x) => x.id !== edit.id) } }); state.config.labelList = r.labelList; d.close(); done?.(null); }
      catch (er) { fail(er); }
    });
    fm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const sb = $("#lab-form [type=submit]", d); if (sb?.disabled) return;
      // 编辑：只改颜色，名字不变。新增：有填名字就用，没填才用颜色名
      const colourName = l.color === "0" ? "Default" : state.config.labels[l.color]?.name || l.color;
      l.name = edit ? edit.name : (l.name.trim() || colourName);
      setBusy([sb], true);
      try {
        let r;
        if (edit) r = await api("/api/label-list", { method: "PUT", body: { labels: state.config.labelList.map((x) => (x.id === edit.id ? { ...x, ...l, template_id: l.template_id || null } : x)) } });
        else r = await api("/api/label-list", { method: "POST", body: { ...l, template_id: l.template_id || null } });
        state.config.labelList = r.labelList;
        d.close(); chime("ok");
        done?.(r.label || r.labelList.find((x) => x.id === edit?.id));
      } catch (er) { $("#l-err").textContent = er.message; } finally { if (document.contains(sb)) setBusy([sb], false); }
    });
  });
  draw();
}

