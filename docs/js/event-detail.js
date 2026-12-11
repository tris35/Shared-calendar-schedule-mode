// event-detail.js — 活动详细 · Event details
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 活动：详细 ----------------
let detail = null, pending = [];
async function openDetail(id) {
  try { [detail] = await Promise.all([api(`/api/events/${id}`), ensurePeople()]); } catch (e) { return fail(e); }
  pending = [];
  drawDetail();
}
// 生日活动：满满的派对插图（彩旗、一堆气球、三层蛋糕、礼物、欢呼的小人），打开时两边礼炮喷彩纸；
// 寿星本人打开时，自己的头像从蛋糕后面跳出来
function bdArt(e) {
  const mine = e.birthday_user_id && state.me && Number(e.birthday_user_id) === Number(state.me.id);
  const C = ["#f472b6", "#a78bfa", "#fbbf24", "#60a5fa", "#34d399", "#fb7185", "#f97316"];
  // 一直飘落的彩纸 + 打开时两边礼炮喷出来的彩纸
  const fall = Array.from({ length: 34 }, (_, i) => `<i style="--x:${(i * 29) % 100}%;--d:${(i % 7) * .4}s;--c:${C[i % 7]};--r:${(i * 47) % 360}deg;--w:${i % 3 ? 7 : 5}px"></i>`).join("");
  const pop = Array.from({ length: 36 }, (_, i) => { const L = i % 2 === 0, a = 20 + ((i * 37) % 55); return `<b class="bd-pop ${L ? "l" : "r"}" style="--a:${L ? -a : a}deg;--dist:${150 + ((i * 53) % 140)}px;--c:${C[i % 7]};--d:${(i % 6) * .03}s"></b>`; }).join("");
  // 气球（颜色、位置、大小）
  const bal = (x, y, r, c, d) => `<g class="bd-bal" style="animation-delay:${d}s"><path d="M${x} ${y + r * 1.2} q-4 ${30} ${3} ${70}" stroke="#cbd5e1" stroke-width="1.2" fill="none"/><ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.2}" fill="${c}"/><path d="M${x - 3} ${y + r * 1.2} l3 -4 3 4z" fill="${c}"/><ellipse cx="${x - r * .35}" cy="${y - r * .4}" rx="${r * .22}" ry="${r * .35}" fill="#fff" opacity=".5"/></g>`;
  // 欢呼的 Q 版小人（原创）：大头、腮红、举手
  const kid = (x, y, hair, shirt, hat, flip, d) => `<g transform="translate(${x} ${y}) scale(${flip ? -.62 : .62} .62)"><g class="bd-kid" style="animation-delay:${d}s">
    <path d="M-15 14 Q-17 34 -11 38 H11 Q17 34 15 14 Q0 6 -15 14z" fill="${shirt}"/>
    <path d="M-14 18 L-30 -6" stroke="#ffe0cc" stroke-width="7" stroke-linecap="round"/><path d="M14 18 L30 -6" stroke="#ffe0cc" stroke-width="7" stroke-linecap="round"/>
    <circle cx="0" cy="-12" r="26" fill="#ffe0cc"/>
    <path d="M-27 -10 Q-28 -42 0 -40 Q28 -42 27 -10 Q20 -24 6 -26 Q2 -18 -6 -24 Q-18 -22 -27 -10z" fill="${hair}"/>
    <path d="M-14 -8 q4 -6 8 0 M6 -8 q4 -6 8 0" stroke="#1f2937" stroke-width="3" fill="none" stroke-linecap="round"/>
    <ellipse cx="-16" cy="1" rx="5" ry="3" fill="#fb7185" opacity=".6"/><ellipse cx="16" cy="1" rx="5" ry="3" fill="#fb7185" opacity=".6"/>
    <path d="M-6 2 Q0 10 6 2z" fill="#be123c"/>
    ${hat ? `<path d="M-12 -36 L0 -66 L12 -36 Z" fill="${hat}"/><path d="M-8 -46 h16 M-4 -56 h8" stroke="#fff" stroke-width="3"/><circle cx="0" cy="-67" r="5" fill="#fde047"/>` : ""}
  </g></g>`;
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
      ${kid(44, 168, "#7c4a2d", "#60a5fa", "#f472b6", false, 0)}${kid(84, 178, "#111827", "#fbbf24", "", false, -.4)}
      ${kid(318, 178, "#a16207", "#f472b6", "", true, -.2)}${kid(358, 168, "#3f2a1d", "#34d399", "#a78bfa", true, -.6)}
      <g class="bd-hb"><path d="M120 22 h160 l-10 14 10 14 h-160 l10 -14z" fill="#ec4899"/><text x="200" y="41" text-anchor="middle" font-size="17" font-weight="800" fill="#fff" font-family="'Baloo 2','Comic Sans MS','Noto Sans SC',sans-serif">Happy Birthday!</text></g>
    </svg>
    <div class="bd-cannons"><span class="bd-can l">🎉</span><span class="bd-can r">🎉</span>${pop}</div>
    ${mine ? `<div class="bd-me">${avatar(state.me.emoji, state.me.color, "bd-av", state.me.photo)}<b>${esc(t("bd_wish", { n: state.me.name || "" }))}</b></div>` : ""}
  </div>`;
}
function drawDetail() {
  const e = detail, tpl = tplOf(e.template_id), lab = labelOf(e);
  const tickTxt = tpl && tpl.kind !== "normal" ? [e.brand && tplLabel(tpl, e.brand), tpl.kind === "photo" ? e.soft && tplLabel(tpl, e.soft) : e.sales_type && tplLabel(tpl, e.sales_type)].filter(Boolean).join(" · ") : "";
  const posts = (e.feed || []).map((f) => {
    if (f.type === "log") return "";
    const head = `<div class="post-who"><b>${esc(f.author || "—")}</b> · ${esc(ago(f.created_at))}</div>`;
    const del = canEdit() ? `<button class="x" data-del-${f.type}="${f.id}" aria-label="${t("delete")}">✕</button>` : "<span></span>";
    if (f.type === "comment") return `<div class="post"><span></span><div>${head}<div class="post-body">${esc(f.body)}</div></div>${del}</div>`;
    return `<div class="post"><span></span><div>${head}${f.caption ? `<div class="post-body">${esc(f.caption)}</div>` : ""}<a href="${f.url || photoUrl(f.id)}" target="_blank" rel="noopener"><img src="${f.url || photoUrl(f.id)}" alt="" loading="lazy"></a></div>${del}</div>`;
  }).join("");
  // 像 Google 日历：颜色方块 + 大标题、日期时间，下面一行一行（图标 + 大字 + 小字说明）
  const day = fmtDay(ymdIn(e.start), { year: "numeric", month: "long", day: "numeric", weekday: "long" });
  // 有时间的活动跨到另一天：结束时间前面加上结束日期
  const endDay = e.end && ymdIn(e.end) !== ymdIn(e.start) ? fmtDay(ymdIn(e.end), { year: "numeric", month: "short", day: "numeric", weekday: "short" }) + " " : "";
  const time = e.all_day ? t("all_day") : `${fmtTime(e.start)}${e.end ? " – " + endDay + fmtTime(e.end) : ""}`;
  const evRow = (icon, main, sub = "", bad = false) => `<div class="evd-row${bad ? " bad" : ""}"><span class="evd-ic" aria-hidden="true">${icon}</span><div><div class="evd-main">${main}</div>${sub ? `<div class="evd-sub">${sub}</div>` : ""}</div></div>`;
  const PEN_I = '<svg viewBox="0 0 24 24"><path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z"/></svg>';
  showDlg("#dlg", `<div class="dlg">
    <div class="dlg-head evd-head">${dlgBack ? `<button type="button" class="btn ghost sm evd-back" data-close>‹ ${t("back")}</button>` : "<span></span>"}<button class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">
      ${e.birthday_user_id ? bdArt(e) : ""}
      <div class="evd-hero"><span class="evd-sq" style="--c:${esc(lab ? labelHex(lab.color) : evColor(e))}"></span>
        <div><h2 class="evd-title raw">${esc(e.title)}</h2><div class="evd-when">${esc(day)}<span>${esc(time)}</span></div></div></div>
      <div class="evd-rows">
        ${lab ? evRow(ICON.rates, `<span class="evd-dot" style="--c:${esc(labelHex(lab.color))}" title="${esc(lab.name)}"></span>`, t("label")) : ""}
        ${tpl ? evRow(tpl.kind === "photo" ? ICON.photo : tpl.kind === "sales" ? ICON.sales : ICON.calendar, esc(tplName(tpl)) + (tickTxt ? ` · ${esc(tickTxt)}` : ""), t("template")) : e.birthday_user_id ? "" : evRow(ICON.calendar, t("untagged_title"), t("template"), true)}
        ${e.person_name ? evRow(ICON.people, `${esc(e.person_emoji || "")} ${esc(e.person_name)}`, t("person_ic")) : tpl && tpl.kind !== "normal" ? evRow(ICON.people, t("need_person"), t("person_ic"), true) : ""}
        ${(tpl?.fields || []).filter((x) => e.extra?.[x.id] != null && e.extra[x.id] !== "").map((x) => evRow(ICON.note, esc(x.type === "amount" ? Number(e.extra[x.id]).toLocaleString(undefined, { maximumFractionDigits: 2 }) : x.type === "date" ? fmtDay(e.extra[x.id], { year: "numeric", month: "short", day: "numeric" }) : e.extra[x.id]), esc(x.name))).join("")}
        ${e.notes ? evRow(ICON.note, `<span class="notes">${esc(e.notes)}</span>`, t("notes")) : ""}
        ${e.creator_name ? evRow(PEN_I, `${esc(e.creator_emoji || "")} ${esc(e.creator_name)}`, t("ev_created")) : ""}
      </div>
      <div class="feed">${posts}</div>
      ${canEdit() ? `<div class="composer"><textarea class="input" id="p-text" placeholder="${t("post_ph")}" style="min-height:64px"></textarea>
        <div class="thumbs" id="p-thumbs"></div>
        <div class="row" style="justify-content:space-between"><label class="btn ghost sm" style="cursor:pointer">${ICON.img}${t("photos")}<input type="file" id="p-files" accept="image/*" multiple hidden></label><button class="btn sm" id="p-send">${t("post")}</button></div></div>` : ""}
    </div>
    ${canEdit() ? `<div class="dlg-foot"><button class="btn danger" id="d-del">${t("delete")}</button><span class="spacer"></span><button class="btn ghost" id="d-edit">${t("edit")}</button></div>` : ""}
  </div>`, (d) => {
    $("#d-edit", d)?.addEventListener("click", () => openForm(detail));
    $("#d-del", d)?.addEventListener("click", async () => {
      if (!(await confirmBox({ title: t("cf_event"), text: t("cf_event_t", { n: e.title }), ok: t("delete") }))) return;
      try { await api(`/api/events/${e.id}`, { method: "DELETE" }); d.close(); toast(t("deleted")); refreshCalendar(); } catch (er) { fail(er); }
    });
    d.querySelector(".feed").onclick = async (ev) => {
      const c = ev.target.closest("[data-del-comment]"), p = ev.target.closest("[data-del-photo]");
      if (!c && !p) return;
      if (!(await confirmBox({ title: t(c ? "cf_comment" : "cf_photo"), text: t("cf_cant_undo"), ok: t("delete") }))) return;
      try {
        if (c) await api(`/api/comments/${c.dataset.delComment}`, { method: "DELETE" });
        else if (p) await api(`/api/photos/${p.dataset.delPhoto}`, { method: "DELETE" });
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
        detail = await api(`/api/events/${e.id}/posts`, { method: "POST", body: fd });
        pending = []; drawDetail(); chime("ok");
      } catch (er) { fail(er); ev.target.disabled = false; }
    });
  });
  // 寿星本人第一次打开：轻轻「叮」一声
  if (e.birthday_user_id && state.me && Number(e.birthday_user_id) === Number(state.me.id) && !e._bd) { e._bd = 1; setTimeout(() => chime("saved"), 500); }
}
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 1280 / Math.max(bmp.width, bmp.height)); // 照片缩小，省照片空间
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), "image/jpeg", 0.8));
  } catch { return file; }
}
function refreshCalendar() { if (state.page === "calendar") { (state.calView === "year" ? loadYear : loadMonth)(); loadUntagged(); } }
