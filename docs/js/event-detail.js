// event-detail.js — 活动详细 · Event details
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 活动：详细 ----------------
let detail = null, pending = [];
const dcal = (e) => String(e?.calendar_id || SESSION.cal); // 这个活动自己的日历（从通知打开的可能是别的日历）
async function openDetail(id) {
  try { [detail] = await Promise.all([api(`/api/events/${id}`), ensurePeople()]); } catch (e) { return fail(e); }
  pending = [];
  drawDetail();
}
// 生日活动：满满的派对插图（彩旗、一堆气球、三层蛋糕、礼物），打开时两边礼炮喷彩纸；
// 寿星本人打开时，自己的头像从蛋糕后面跳出来
function bdArt(e) {
  const mine = e.birthday_user_id && state.me && Number(e.birthday_user_id) === Number(state.me.id);
  const C = ["#f472b6", "#a78bfa", "#fbbf24", "#60a5fa", "#34d399", "#fb7185", "#f97316"];
  // 一直飘落的彩纸 + 打开时两边礼炮喷出来的彩纸
  const fall = Array.from({ length: 34 }, (_, i) => `<i style="--x:${(i * 29) % 100}%;--d:${(i % 7) * .4}s;--c:${C[i % 7]};--r:${(i * 47) % 360}deg;--w:${i % 3 ? 7 : 5}px"></i>`).join("");
  const pop = Array.from({ length: 36 }, (_, i) => { const L = i % 2 === 0, a = 20 + ((i * 37) % 55); return `<b class="bd-pop ${L ? "l" : "r"}" style="--a:${L ? -a : a}deg;--dist:${150 + ((i * 53) % 140)}px;--c:${C[i % 7]};--d:${(i % 6) * .03}s"></b>`; }).join("");
  // 气球（颜色、位置、大小）
  const bal = (x, y, r, c, d) => `<g class="bd-bal" style="animation-delay:${d}s"><path d="M${x} ${y + r * 1.2} q-4 ${30} ${3} ${70}" stroke="#cbd5e1" stroke-width="1.2" fill="none"/><ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.2}" fill="${c}"/><path d="M${x - 3} ${y + r * 1.2} l3 -4 3 4z" fill="${c}"/><ellipse cx="${x - r * .35}" cy="${y - r * .4}" rx="${r * .22}" ry="${r * .35}" fill="#fff" opacity=".5"/></g>`;
  // 彩旗
  const flags = Array.from({ length: 16 }, (_, i) => { const x = 14 + i * 25, y = 8 + Math.sin(i / 15 * Math.PI) * 14; return `<path class="bd-flag" style="animation-delay:${i * .08}s" d="M${x - 10} ${y} L${x + 10} ${y + 1} L${x} ${y + 20}z" fill="${C[i % 7]}"/>`; }).join("");
  const spark = (x, y, r, c, d) => `<path class="bd-spark" style="animation-delay:${d}s" d="M${x} ${y - r} Q${x + r * .2} ${y - r * .2} ${x + r} ${y} Q${x + r * .2} ${y + r * .2} ${x} ${y + r} Q${x - r * .2} ${y + r * .2} ${x - r} ${y} Q${x - r * .2} ${y - r * .2} ${x} ${y - r}z" fill="${c}"/>`;
  const gift = (x, y, w, c, rib) => `<g transform="translate(${x} ${y})"><rect x="${-w / 2}" y="${-w * .8}" width="${w}" height="${w * .8}" rx="3" fill="${c}"/><rect x="${-w / 2 - 2}" y="${-w * .95}" width="${w + 4}" height="${w * .2}" rx="2" fill="${c}" opacity=".85"/><rect x="-3" y="${-w * .95}" width="6" height="${w * .95}" fill="${rib}"/><path d="M0 ${-w * .95} q-12 -14 -14 -2z M0 ${-w * .95} q12 -14 14 -2z" fill="${rib}"/></g>`;
  return `<div class="bd-art${mine ? " mine" : ""}" aria-hidden="true">
    <div class="bd-conf">${fall}</div>
    <svg class="bd-svg" viewBox="0 0 400 210" preserveAspectRatio="xMidYMax meet">
      <path d="M2 6 Q200 40 398 6" stroke="#f9a8d4" stroke-width="2" fill="none"/>${flags}
      ${bal(36, 70, 22, "#c084fc", 0)}${bal(70, 52, 18, "#fb7185", -.8)}${bal(98, 84, 15, "#fbbf24", -1.6)}
      ${bal(300, 60, 20, "#60a5fa", -.4)}${bal(336, 78, 24, "#f472b6", -1.2)}${bal(368, 50, 16, "#34d399", -2)}
      ${spark(130, 40, 9, "#fbbf24", 0)}${spark(270, 34, 7, "#f472b6", .5)}${spark(20, 130, 6, "#a78bfa", 1)}${spark(386, 128, 8, "#fbbf24", .3)}${spark(160, 92, 5, "#60a5fa", .8)}${spark(242, 96, 6, "#34d399", 1.2)}
      <!-- 三层蛋糕 -->
      <g transform="translate(200 0)"><g class="bd-cake">
        <ellipse cx="0" cy="204" rx="78" ry="6" fill="#000" opacity=".06"/>
        <rect x="-70" y="194" width="140" height="10" rx="5" fill="#93c5fd"/>
        <rect x="-58" y="160" width="116" height="36" rx="8" fill="#f9a8d4"/><path d="M-58 166 q7 10 14 0 q7 10 14 0 q7 10 14 0 q7 10 14 0 q7 10 14 0 q7 10 14 0 q7 10 14 0 q7 10 14 0 v-8 h-116z" fill="#fff"/>
        ${Array.from({ length: 7 }, (_, i) => `<circle cx="${-48 + i * 16}" cy="184" r="3" fill="${C[i]}"/>`).join("")}
        <rect x="-42" y="130" width="84" height="32" rx="8" fill="#c4b5fd"/><path d="M-42 136 q7 9 14 0 q7 9 14 0 q7 9 14 0 q7 9 14 0 q7 9 14 0 q7 9 14 0 v-7 h-84z" fill="#fff"/>
        <rect x="-28" y="104" width="56" height="28" rx="7" fill="#fde68a"/><path d="M-28 110 q7 8 14 0 q7 8 14 0 q7 8 14 0 q7 8 14 0 v-6 h-56z" fill="#fff"/>
        ${[-16, 0, 16].map((x, i) => `<rect x="${x - 2}" y="86" width="4" height="18" rx="2" fill="${C[i + 3]}"/><path class="bd-flame" style="animation-delay:${i * .15}s" d="M${x} 72 q7 9 0 14 q-7 -5 0 -14z" fill="#fbbf24"/>`).join("")}
      </g></g>
      ${gift(118, 204, 30, "#60a5fa", "#fde047")}${gift(150, 204, 20, "#f472b6", "#fff")}${gift(256, 204, 24, "#34d399", "#f472b6")}${gift(286, 204, 32, "#a78bfa", "#fbbf24")}
      <g class="bd-hb"><path d="M120 22 h160 l-10 14 10 14 h-160 l10 -14z" fill="#ec4899"/><text x="200" y="41" text-anchor="middle" font-size="17" font-weight="800" fill="#fff" font-family="'Baloo 2','Comic Sans MS','Noto Sans SC',sans-serif">Happy Birthday!</text></g>
    </svg>
    <div class="bd-cannons"><span class="bd-can l">🎉</span><span class="bd-can r">🎉</span>${pop}</div>
    ${mine ? `<div class="bd-me">${avatar(state.me.emoji, state.me.color, "bd-av", state.me.photo)}<b>${esc(t("bd_wish", { n: state.me.name || "" }))}</b></div>` : ""}
  </div>`;
}
// 留言 / 照片像聊天：自己的在右边、别人的在左边；每天第一则上面有日期；活动的变更在中间（头像 + 做了什么）
// 指着（手机：点一下）才显示时间和是谁
const EMOJI = ["😀", "😂", "🥰", "😍", "😊", "😉", "😎", "🤔", "😮", "😢", "😭", "😡", "🥳", "😴", "🤩", "😅", "👍", "👎", "👏", "🙏", "💪", "👌", "✌️", "👆", "👉", "🤝", "❤️", "🧡", "💛", "💚", "💙", "💜", "💯", "🔥", "✨", "🎉", "🎂", "🎁", "💐", "🌸", "💍", "👰", "🤵", "📷", "🎥", "📍", "⏰", "✅", "❌", "⚠️", "❗", "❓"];
const QUICK_RX = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
async function react(type, id, emoji) {
  const body = $("#dlg .dlg-body"), top = body?.scrollTop || 0;
  try { detail = await api(`/api/events/${detail.id}/reactions`, { method: "POST", cal: dcal(detail), body: { type, target: Number(id), emoji } }); drawDetail(); const b = $("#dlg .dlg-body"); if (b) b.scrollTop = top; }
  catch (er) { fail(er); }
}
function closeRxBar() { $$("#dlg .rx-bar").forEach((x) => x.remove()); }
function openRxBar(bubble) {
  closeRxBar();
  if (!bubble?.dataset.rt) return;
  const bar = document.createElement("div");
  bar.className = "rx-bar"; bar.setAttribute("role", "menu");
  bar.dataset.rt = bubble.dataset.rt; bar.dataset.rid = bubble.dataset.rid;
  bar.innerHTML = QUICK_RX.map((x) => `<button type="button" role="menuitem" data-rx="${x}">${x}</button>`).join("") + `<button type="button" class="rx-more" data-rx-more aria-label="${t("more_emoji")}">+</button>`;
  bubble.closest(".msg").appendChild(bar);
  bar.querySelector("button")?.focus({ preventScroll: true });
}
const FEED_FIELDS = { title: "fl_title", time: "fl_time", notes: "fl_notes", label: "fl_label", member: "fl_member", remind: "fl_remind", location: "fl_location", url: "fl_url" };
function feedHtml(feed) {
  if (!calPeople) { calPeople = []; api("/api/people").then((p) => { calPeople = p; if (detail && $("#dlg .feed")) drawDetail(); }).catch(() => {}); }
  const thisYear = ymdIn(new Date().toISOString()).slice(0, 4);
  const dayTxt = (ymd) => fmtDay(ymd, ymd.slice(0, 4) === thisYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
  const tip = (f) => `${dayTxt(ymdIn(f.created_at))}, ${fmtTime(f.created_at)} · ${f.author || "—"}`;
  const who = (name) => (calPeople || []).find((p) => p.name === name);
  let lastDay = "";
  return feed.map((f) => {
    const ymd = ymdIn(f.created_at);
    const day = ymd !== lastDay ? `<div class="feed-day"><span>${esc(dayTxt(ymd))}</span></div>` : "";
    lastDay = ymd;
    const tp = `data-tip="${esc(tip(f))}" tabindex="0"`;
    if (f.type === "log") {
      const p = who(f.author);
      const [kind, list = ""] = String(f.body || "").split(":");
      const what = kind === "created" ? t("fl_created") : t("fl_updated", { f: list.split(",").filter((x) => FEED_FIELDS[x]).map((x) => t(FEED_FIELDS[x])).join(lang === "zh" ? "、" : ", ") });
      return `${day}<div class="feed-log"><span class="feed-tip" ${tp}><span class="feed-av">${avatar(p?.emoji || "🙂", p?.color, "sm", p?.avatar || "")}</span>${esc(what)}</span></div>`;
    }
    const mine = !!f.author && f.author === state.me?.name;
    const del = canEdit() ? `<button class="x" data-del-${f.type}="${f.id}" aria-label="${t("delete")}">✕</button>` : "";
    const size = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
    const body = f.type === "comment" ? `<div class="post-body">${esc(f.body)}</div>`
      : f.type === "file" ? `<button type="button" class="file-msg" data-dl-file="${f.id}" aria-label="${esc(t("file_dl", { n: f.name }))}"><span class="file-ic" aria-hidden="true">📄</span><span class="file-txt"><b>${esc(f.name)}</b><small>${size(f.size)}</small></span></button>`
      : `${f.caption ? `<div class="post-body">${esc(f.caption)}</div>` : ""}<a href="${f.url || photoUrl(f.id)}" target="_blank" rel="noopener" data-photo-open><img src="${f.url || photoUrl(f.id)}" alt="" loading="lazy"></a>`;
    // 表情回应：❤️ 2 👍 1；指着 / 点一下看是谁
    const groups = [];
    for (const r of f.reactions || []) { let g = groups.find((x) => x.emoji === r.emoji); if (!g) groups.push((g = { emoji: r.emoji, names: [], mine: false })); g.names.push(r.author || "—"); if (r.user_id === state.me?.id) g.mine = true; }
    const rx = groups.length ? `<div class="rx">${groups.map((g) => `<span class="rx-chip feed-tip${g.mine ? " on" : ""}" data-tip="${esc(g.names.join(", "))}" tabindex="0">${esc(g.emoji)}${g.names.length > 1 ? ` <b>${g.names.length}</b>` : ""}</span>`).join("")}</div>` : "";
    const can = canEdit();
    return `${day}<div class="msg${mine ? " mine" : ""}${f.type === "photo" ? " pic" : ""}${f.type === "file" ? " filemsg" : ""}"><div class="msg-col"><div class="bubble feed-tip" ${tp}${can ? ` data-rt="${f.type}" data-rid="${f.id}"` : ""}>${body}</div>${rx}</div><span class="msg-time">${esc(fmtTime(f.created_at))}</span>${can ? `<button type="button" class="rx-btn" data-rx-open aria-label="${t("react")}">☺</button>` : ""}${del}</div>`;
  }).join("");
}
function drawDetail() {
  const e = detail, tpl = tplOf(e.template_id), lab = labelOf(e);
  const tickTxt = tpl && tpl.kind !== "normal" ? [e.brand && tplLabel(tpl, e.brand), tpl.kind === "photo" ? e.soft && tplLabel(tpl, e.soft) : e.sales_type && tplLabel(tpl, e.sales_type)].filter(Boolean).join(" · ") : "";
  const posts = feedHtml(e.feed || []);
  // 像 Google 日历：颜色方块 + 大标题、日期时间，下面一行一行（图标 + 大字 + 小字说明）
  const day = fmtDay(ymdIn(e.start), { year: "numeric", month: "long", day: "numeric", weekday: "long" });
  // 有时间的活动跨到另一天：结束时间前面加上结束日期
  const endDay = e.end && ymdIn(e.end) !== ymdIn(e.start) ? fmtDay(ymdIn(e.end), { year: "numeric", month: "short", day: "numeric", weekday: "short" }) + " " : "";
  const time = e.all_day ? t("all_day") : `${fmtTime(e.start)}${e.end ? " – " + endDay + fmtTime(e.end) : ""}`;
  // 活动有自己的时区（例如纽约 09:00）：另外显示当地时间
  const zoneTime = !e.all_day && e.time_zone && tzGmt(e.time_zone, Date.parse(e.start)) !== tzGmt(tz(), Date.parse(e.start))
    ? `${ymdIn(e.start, e.time_zone) !== ymdIn(e.start) ? fmtDay(ymdIn(e.start, e.time_zone), { month: "short", day: "numeric", weekday: "short" }) + " " : ""}${fmtTime(e.start, e.time_zone)}${e.end ? " – " + fmtTime(e.end, e.time_zone) : ""}` : "";
  const evRow = (icon, main, sub = "", bad = false) => `<div class="evd-row${bad ? " bad" : ""}"><span class="evd-ic" aria-hidden="true">${icon}</span><div><div class="evd-main">${main}</div>${sub ? `<div class="evd-sub">${sub}</div>` : ""}</div></div>`;
  const PEN_I = '<svg viewBox="0 0 24 24"><path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z"/></svg>';
  showDlg("#dlg", `<div class="dlg">
    <div class="dlg-head evd-head">${dlgBack ? `<button type="button" class="btn ghost sm evd-back" data-close>‹ ${t("back")}</button>` : "<span></span>"}<button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">
      ${e.birthday_user_id ? bdArt(e) : ""}
      <div class="evd-hero"><span class="evd-sq" style="--c:${esc(lab ? labelHex(lab.color) : evColor(e))}"></span>
        <div><h2 class="evd-title raw">${esc(e.title)}</h2><div class="evd-when">${esc(day)}<span>${esc(time)}</span>${zoneTime ? `<span class="evd-zone"><span aria-hidden="true">🌐</span> ${esc(tzCity(e.time_zone))} ${esc(zoneTime)} <small>${esc(tzGmt(e.time_zone, Date.parse(e.start)))}</small></span>` : ""}</div></div></div>
      <div class="evd-rows">
        ${lab ? evRow(ICON.rates, `<span class="evd-dot" style="--c:${esc(labelHex(lab.color))}" title="${esc(lab.name)}"></span>`, t("label")) : ""}
        ${tpl ? evRow(tpl.kind === "photo" ? ICON.photo : tpl.kind === "sales" ? ICON.sales : ICON.calendar, esc(tplName(tpl)) + (tickTxt ? ` · ${esc(tickTxt)}` : ""), t("template")) : ""}
        ${e.person_name ? evRow(ICON.people, `${esc(e.person_emoji || "")} ${esc(e.person_name)}`, t("person_ic")) : tpl && tpl.kind !== "normal" ? evRow(ICON.people, t("need_person"), t("person_ic"), true) : ""}
        ${(tpl?.fields || []).filter((x) => e.extra?.[x.id] != null && e.extra[x.id] !== "").map((x) => evRow(ICON.note, esc(x.type === "amount" ? Number(e.extra[x.id]).toLocaleString(undefined, { maximumFractionDigits: 2 }) : x.type === "date" ? fmtDay(e.extra[x.id], { year: "numeric", month: "short", day: "numeric" }) : e.extra[x.id]), esc(x.name))).join("")}
        ${e.repeat ? evRow('<svg viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/></svg>', esc(describeRepeat(e.repeat, e.repeat.first_date || ymdIn(e.start))), t("repeat")) : ""}
        ${Array.isArray(e.reminders) ? (e.reminders.length ? evRow(ICON.bell, esc(remindText({ reminders: e.reminders })), t("remind")) : "") : e.remind ? evRow(ICON.bell, t("rm_legacy"), t("remind")) : ""}
        ${e.notes ? evRow(ICON.note, `<span class="notes">${esc(e.notes)}</span>`, t("notes")) : ""}
        ${e.location ? evRow('<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>', `<a href="${esc(mapHref(e.location))}" target="_blank" rel="noopener">${isLinkLoc(e.location) ? "Google Maps" : esc(e.location)}</a>`, t("location")) : ""}
        ${e.url ? evRow('<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>', `<a href="${esc(/^https?:\/\//i.test(e.url) ? e.url : "https://" + e.url)}" target="_blank" rel="noopener" class="evd-url">${esc(e.url)}</a>`, t("url")) : ""}
        ${e.creator_name ? evRow(PEN_I, `${esc(e.creator_emoji || "")} ${esc(e.creator_name)}`, t("ev_created")) : ""}
      </div>
      <div class="feed">${posts}</div>
      ${canEdit() ? `<div class="composer"><textarea class="input" id="p-text" placeholder="${t("post_ph")}" style="min-height:64px"></textarea>
        <div class="thumbs" id="p-thumbs"></div>
        <div class="row cmp-row"><span class="row" style="gap:6px;position:relative">
          <button type="button" class="icon-btn cmp-btn" id="p-emo" aria-label="${t("emoji")}" aria-expanded="false">☺</button>
          <button type="button" class="icon-btn cmp-btn" id="p-att" aria-label="${t("attach")}" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg></button>
          <div class="pop-menu" id="p-att-menu" hidden><label class="pop-item">${ICON.img}${t("photos")}<input type="file" id="p-files" accept="image/*" multiple hidden></label><label class="pop-item"><span aria-hidden="true">📄</span>${t("files")}<input type="file" id="d-files" multiple hidden></label></div>
          <div class="emo-grid pop-menu" id="p-emo-panel" hidden>${EMOJI.map((x) => `<button type="button" data-emo="${x}">${x}</button>`).join("")}</div>
        </span><button class="btn sm" id="p-send">${t("post")}</button></div></div>` : ""}
    </div>
    ${canEdit() ? `<div class="dlg-foot"><button class="btn danger" id="d-del">${t("delete")}</button><span class="spacer"></span><button class="btn ghost" id="d-edit">${t("edit")}</button></div>` : ""}
  </div>`, (d) => {
    $("#d-edit", d)?.addEventListener("click", () => openForm(detail));
    $("#d-del", d)?.addEventListener("click", async () => {
      // 重复活动：问要删哪些；普通活动：确定吗？
      let scope = "";
      if (e.repeat) { scope = await scopeBox({ title: t("sc_del"), options: ["one", "following", "all"], ok: t("delete"), danger: true }); if (!scope) return; }
      else if (!(await confirmBox({ title: t("cf_event"), text: t("cf_event_t", { n: e.title }), ok: t("delete") }))) return;
      try { await api(`/api/events/${e.id}${scope ? `?scope=${scope}` : ""}`, { method: "DELETE", cal: dcal(e) }); d.close(); toast(t("deleted")); refreshCalendar(); } catch (er) { fail(er); }
    });
    // 附加文件：下载（带登录）、删除、上传
    d.querySelector(".dlg-body").addEventListener("click", async (ev) => {
      const dl = ev.target.closest("[data-dl-file]"), del = ev.target.closest("[data-del-file]");
      if (dl) {
        const f = e.files.find((x) => String(x.id) === dl.dataset.dlFile);
        try {
          await download(`/api/files/${f.id}`, f.name, dcal(e));
        } catch (er) { fail(er); }
      }
      if (del) {
        if (!(await confirmBox({ title: t("cf_file"), text: t("cf_cant_undo"), ok: t("delete") }))) return;
        try { await api(`/api/files/${del.dataset.delFile}`, { method: "DELETE", cal: dcal(e) }); openDetail(e.id); } catch (er) { fail(er); }
      }
    });
    $("#d-files", d)?.addEventListener("change", async (ev) => {
      const files = [...ev.target.files];
      if (!files.length) return;
      if (files.some((x) => x.size > 10 * 1024 * 1024)) return fail(new Error(t("file_big")));
      try { const fd = new FormData(); for (const x of files.slice(0, 10)) fd.append("files", x, x.name); detail = await api(`/api/events/${e.id}/files`, { method: "POST", cal: dcal(e), body: fd }); drawDetail(); chime("ok"); }
      catch (er) { fail(er); }
    });
    const feed = d.querySelector(".feed");
    // 长按（手机）/ 右键（电脑）：选表情回应
    let pressT = 0, pressed = false;
    feed.addEventListener("contextmenu", (ev) => { const b = ev.target.closest(".bubble[data-rt]"); if (!b) return; ev.preventDefault(); openRxBar(b); });
    feed.addEventListener("touchstart", (ev) => { const b = ev.target.closest(".bubble[data-rt]"); if (!b) return; pressed = false; clearTimeout(pressT); pressT = setTimeout(() => { pressed = true; openRxBar(b); navigator.vibrate?.(15); }, 450); }, { passive: true });
    for (const k of ["touchend", "touchmove", "touchcancel"]) feed.addEventListener(k, () => clearTimeout(pressT), { passive: true });
    // 双击 = ❤️
    feed.addEventListener("dblclick", (ev) => { const b = ev.target.closest(".bubble[data-rt]"); if (!b) return; ev.preventDefault(); clearTimeout(photoT); window.getSelection?.().removeAllRanges(); react(b.dataset.rt, b.dataset.rid, "❤️"); });
    // 照片：等一下确定不是双击才打开
    let photoT = 0;
    feed.addEventListener("click", (ev) => { const a = ev.target.closest("[data-photo-open]"); if (!a) return; ev.preventDefault(); if (pressed) return; clearTimeout(photoT); if (ev.detail > 1) return; photoT = setTimeout(() => window.open(a.href, "_blank", "noopener"), 280); }, true);
    d.addEventListener("click", (ev) => { if (ev.target.isConnected && !ev.target.closest(".rx-bar, [data-rx-open], .bubble")) closeRxBar(); });
    // 留言框：表情、附件
    const emoBtn = $("#p-emo", d), attBtn = $("#p-att", d), emoP = $("#p-emo-panel", d), attM = $("#p-att-menu", d);
    const pop = (btn, el, open) => { if (!btn) return; el.hidden = !open; btn.setAttribute("aria-expanded", String(open)); };
    emoBtn?.addEventListener("click", () => { pop(attBtn, attM, false); pop(emoBtn, emoP, emoP.hidden); });
    attBtn?.addEventListener("click", () => { pop(emoBtn, emoP, false); pop(attBtn, attM, attM.hidden); });
    emoP?.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-emo]"); if (!b) return;
      const ta = $("#p-text", d), s = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? s;
      ta.value = ta.value.slice(0, s) + b.dataset.emo + ta.value.slice(en);
      ta.selectionStart = ta.selectionEnd = s + b.dataset.emo.length; ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    attM?.addEventListener("change", () => pop(attBtn, attM, false));
    d.addEventListener("click", (ev) => { if (!ev.target.closest("#p-emo, #p-att, #p-emo-panel, #p-att-menu")) { pop(emoBtn, emoP, false); pop(attBtn, attM, false); } });
    feed.onclick = async (ev) => {
      if (pressed) { pressed = false; return; }
      const rxPick = ev.target.closest("[data-rx]");
      if (rxPick) { const bar = rxPick.closest(".rx-bar"); return react(bar.dataset.rt, bar.dataset.rid, rxPick.dataset.rx); }
      const more = ev.target.closest("[data-rx-more]");
      if (more) { const bar = more.closest(".rx-bar"); bar.classList.add("full"); bar.innerHTML = EMOJI.map((x) => `<button type="button" role="menuitem" data-rx="${x}">${x}</button>`).join(""); return; }
      const opener = ev.target.closest("[data-rx-open]");
      if (opener) return openRxBar(opener.closest(".msg").querySelector(".bubble"));
      const c = ev.target.closest("[data-del-comment]"), p = ev.target.closest("[data-del-photo]");
      // 手机：点一下显示时间和是谁，再点一下收起
      const tipEl = !c && !p && !ev.target.closest("a, [data-dl-file], [data-del-file]") && ev.target.closest("[data-tip]");
      if (tipEl) { const on = !tipEl.classList.contains("tip-on"); $$(".tip-on", d).forEach((x) => x.classList.remove("tip-on")); tipEl.classList.toggle("tip-on", on); return; }
      if (!c && !p) return;
      if (!(await confirmBox({ title: t(c ? "cf_comment" : "cf_photo"), text: t("cf_cant_undo"), ok: t("delete") }))) return;
      try {
        if (c) await api(`/api/comments/${c.dataset.delComment}`, { method: "DELETE", cal: dcal(e) });
        else if (p) await api(`/api/photos/${p.dataset.delPhoto}`, { method: "DELETE", cal: dcal(e) });
        else return;
        openDetail(e.id);
      } catch (er) { fail(er); }
    };
    $("#p-files", d)?.addEventListener("change", (ev) => {
      pending = [...pending, ...ev.target.files].slice(0, 10);
      $("#p-thumbs", d).innerHTML = pending.map((f) => `<img src="${URL.createObjectURL(f)}" alt="">`).join("");
    });
    $("#p-send", d)?.addEventListener("click", async (ev) => {
      const text = $("#p-text", d).value.trim();
      if (!text && !pending.length) return;
      ev.target.disabled = true;
      try {
        const fd = new FormData(); fd.append("text", text);
        for (const f of pending) fd.append("photos", await shrink(f), "photo.jpg");
        detail = await api(`/api/events/${e.id}/posts`, { method: "POST", cal: dcal(e), body: fd });
        pending = []; drawDetail(); chime("ok");
      } catch (er) { fail(er); ev.target.disabled = false; }
    });
  });
  // 寿星本人第一次打开：轻轻「叮」一声
  if (e.birthday_user_id && state.me && Number(e.birthday_user_id) === Number(state.me.id) && !e._bd) { e._bd = 1; setTimeout(() => chime("saved"), 500); }
}
/**
 * 照片缩小成 JPG（最长边 1280，省照片空间）。
 * 手机（尤其是 App 里选的照片）有时 createImageBitmap 打不开 → 改用 <img> 再试；
 * 两种都打不开、原本的格式伺服器也不收 → 直接说「这张照片打不开」，不会默默把照片丢掉。
 */
async function shrink(file) {
  if (!file || !file.size) throw new Error(t("photo_bad"));
  const draw = async (src) => {
    const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
    if (!w || !h) throw new Error("empty");
    const s = Math.min(1, 1280 / Math.max(w, h));
    const c = document.createElement("canvas"); c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    const b = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.8));
    if (!b || !b.size) throw new Error("empty");
    return b;
  };
  try { return await draw(await createImageBitmap(file)); } catch {}
  try {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      return await draw(img);
    } finally { URL.revokeObjectURL(url); }
  } catch {}
  if (["image/jpeg", "image/png", "image/gif", "image/webp"].includes(file.type) && file.size <= 4 * 1024 * 1024) return file;
  throw new Error(t("photo_bad"));
}
function refreshCalendar() { if (state.page === "calendar") { (state.calView === "year" ? loadYear : loadMonth)(); } }
