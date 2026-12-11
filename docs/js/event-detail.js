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
// 生日活动：上面一张会动的插图（蛋糕、气球、彩纸）；寿星本人打开时，自己的头像从蛋糕后面跳出来 + 撒彩纸
function bdArt(e) {
  const mine = e.birthday_user_id && state.me && Number(e.birthday_user_id) === Number(state.me.id);
  const conf = Array.from({ length: 22 }, (_, i) => `<i style="--x:${(i * 37) % 100}%;--d:${(i % 5) * .45}s;--c:${["#f472b6", "#a78bfa", "#fbbf24", "#60a5fa", "#34d399"][i % 5]};--r:${(i * 53) % 360}deg"></i>`).join("");
  return `<div class="bd-art${mine ? " mine" : ""}" aria-hidden="true">
    <div class="bd-conf">${conf}</div>
    <svg class="bd-svg" viewBox="0 0 400 150">
      <g class="bd-bal b1"><path d="M70 150 Q66 110 72 82" stroke="#c4b5fd" fill="none"/><ellipse cx="72" cy="56" rx="26" ry="31" fill="#c084fc"/><path d="M68 86 l4-5 4 5z" fill="#c084fc"/><ellipse cx="63" cy="45" rx="6" ry="10" fill="#fff" opacity=".35"/></g>
      <g class="bd-bal b2"><path d="M330 150 Q336 112 328 88" stroke="#fbcfe8" fill="none"/><ellipse cx="328" cy="62" rx="24" ry="29" fill="#f9a8d4"/><path d="M324 90 l4-5 4 5z" fill="#f9a8d4"/><ellipse cx="320" cy="52" rx="5" ry="9" fill="#fff" opacity=".4"/></g>
      <g class="bd-bal b3"><path d="M368 150 Q360 122 366 104" stroke="#fde68a" fill="none"/><ellipse cx="366" cy="82" rx="19" ry="23" fill="#fcd34d"/><path d="M362 104 l4-4 4 4z" fill="#fcd34d"/></g>
      <g class="bd-star"><path d="M30 92 l7 14 15 2-11 10 3 15-14-8-14 8 3-15-11-10 15-2z" fill="#fbbf24"/></g>
      <g class="bd-cake">
        <rect x="150" y="150" width="100" height="0"/>
        <rect x="152" y="98" width="96" height="44" rx="6" fill="#f9a8d4"/>
        <rect x="152" y="118" width="96" height="7" fill="#7c3aed" opacity=".75"/>
        <path d="M150 100 q8 10 16 0 q8 10 16 0 q8 10 16 0 q8 10 16 0 q8 10 16 0 q8 10 16 0 v-6 h-96z" fill="#fbcfe8"/>
        <rect x="140" y="140" width="120" height="8" rx="4" fill="#93c5fd"/>
        <rect x="197" y="74" width="6" height="22" rx="2" fill="#f472b6"/>
        <path class="bd-flame" d="M200 58 q8 10 0 16 q-8-6 0-16z" fill="#fbbf24"/>
      </g>
    </svg>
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
