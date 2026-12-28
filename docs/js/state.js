// state.js — 状态 · App state
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 状态 ----------------
const state = {
  me: null, config: null, cals: [], page: "calendar", cursor: null, sel: null, events: [], untagged: [],
  notes: { items: [], unread: 0, seen: Number(store.get("notes-seen") || 0) }, actUnread: 0, loadingMonth: false,
};
// 每个日历自己管理：这个日历的创建者或管理员
const isAdmin = () => !!state.config?.admin;
const isTop = () => state.config?.calendarRole === "owner";
const reqIdOf = (n) => (n.kind === "admin_request" && /^admin_request:(\d+)$/.test(n.ref || "") ? Number(n.ref.split(":")[1]) : null);
// 「确定要…吗？」弹窗：删除、移除、登出、拒绝等动作之前都会先问
function confirmBox({ title, text = "", ok, no = "", danger = true }) {
  return new Promise((resolve) => {
    let d = document.getElementById("confirm-dlg");
    if (!d) { d = document.createElement("dialog"); d.id = "confirm-dlg"; d.className = "confirm-dlg"; document.body.append(d); }
    d.innerHTML = `<form method="dialog" class="dlg cf"><div class="cf-ico${danger ? " bad" : ""}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 6.5v7.5"/><circle cx="12" cy="18" r="1.4" fill="#fff" stroke="none"/></svg></div>
      <h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ""}
      <div class="cf-btns"><button class="btn ghost" value="no">${esc(no || t("cancel"))}</button><button class="btn${danger ? " danger-solid" : ""}" value="yes">${esc(ok)}</button></div></form>`;
    d.onclose = () => resolve(d.returnValue === "yes");
    d.onclick = (e) => { if (e.target === d) d.close("no"); };
    d.returnValue = ""; d.showModal(); chime("bad");
    d.querySelector('[value="no"]').focus();
  });
}
window.confirmBox = confirmBox;
// 几个选择 + 取消；选的那一个（取消 = null）
function choiceBox({ title, text = "", options }) {
  return new Promise((resolve) => {
    let d = document.getElementById("confirm-dlg");
    if (!d) { d = document.createElement("dialog"); d.id = "confirm-dlg"; d.className = "confirm-dlg"; document.body.append(d); }
    d.innerHTML = `<form method="dialog" class="dlg cf"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ""}
      <div class="cf-btns one">${options.map(([v, l]) => `<button class="btn" value="${v}">${esc(l)}</button>`).join("")}<button class="btn ghost" value="no">${t("cancel")}</button></div></form>`;
    d.onclose = () => resolve(options.some(([v]) => v === d.returnValue) ? d.returnValue : null);
    d.onclick = (e) => { if (e.target === d) d.close("no"); };
    d.returnValue = ""; d.showModal(); chime("bad"); d.querySelector('[value="no"]').focus();
  });
}
// 重复活动：「只有这个 / 这个和以后的 / 全部」→ 选的那一个（取消 = null）
function scopeBox({ title, options, ok, danger = false }) {
  return new Promise((resolve) => {
    let d = document.getElementById("confirm-dlg");
    if (!d) { d = document.createElement("dialog"); d.id = "confirm-dlg"; d.className = "confirm-dlg"; document.body.append(d); }
    d.innerHTML = `<form method="dialog" class="dlg cf"><h2>${esc(title)}</h2>
      <div class="cf-opts" role="radiogroup" aria-label="${esc(title)}">${options.map((o, i) => `<label class="cf-opt"><input type="radio" name="sc" value="${o}"${i === 0 ? " checked" : ""}><span>${esc(t("sc_" + o))}</span></label>`).join("")}</div>
      <div class="cf-btns"><button class="btn ghost" value="no">${t("cancel")}</button><button class="btn${danger ? " danger-solid" : ""}" value="yes">${esc(ok)}</button></div></form>`;
    d.onclose = () => resolve(d.returnValue === "yes" ? d.querySelector("input[name=sc]:checked")?.value || null : null);
    d.onclick = (e) => { if (e.target === d) d.close("no"); };
    d.returnValue = ""; d.showModal();
    d.querySelector("input[name=sc]:checked")?.focus();
  });
}
// Dashboard 的导览看完 / 跳过 → 记在帐号上（换手机也不会再自动弹出）
window.markTourSeen = (page) => api("/api/auth/me", { method: "PATCH", body: { tour_seen: page } }).then((u) => { state.me = { ...state.me, tours_seen: u.tours_seen || state.me.tours_seen }; }).catch(() => {}); // Dashboard（iframe）也用同一个
async function decide(id, approve) {
  if (!approve && !(await confirmBox({ title: t("cf_reject"), text: t("cf_reject_t"), ok: t("reject") }))) return false;
  try { await api(`/api/admin/requests/${id}`, { method: "POST", body: { approve } }); toast(t(approve ? "approved" : "rejected")); chime("ok"); pollNotes(); return true; }
  catch (e) { fail(e); return false; }
}
const clearPops = () => $$(".pop").forEach((x) => x.remove());
const canEdit = () => state.config?.calendarRole !== "viewer";
// 这个日历里的管理员权力：管理员或这个日历的创建者（Reports、Rate、模板、标签…）
const calAdmin = () => isAdmin();
// "0" = Default：不设颜色，跟 Google 一样用日历本身的颜色（紫色）
const DEFAULT_HEX = "#a479e2";
const labelHex = (color) => (String(color) === "0" ? DEFAULT_HEX : state.config?.labels?.[color]?.hex || "#3b82f6");
// 实心颜色上的字：浅色（例如 Banana）用深色字，深色（例如 Grape）用白字
const inkOf = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "")); if (!m) return "#fff"; const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? "#10131f" : "#fff"; };
const labelOf = (e) => (state.config?.labelList || []).find((l) => l.id === e.label_id);
const evColor = (e) => (e.label && state.config?.labels?.[e.label] ? labelHex(e.label) : labelOf(e)?.color === "0" ? DEFAULT_HEX : e.color || "#3b82f6");
const tplOf = (id) => (state.config?.templates || []).find((x) => x.id === id);
// 头像：有上传照片就用照片，不然用 emoji + 颜色
// ⓘ 提示气泡：默认不显示，点 ⓘ 才打开
const tip = (text) => `<span class="tip"><button type="button" class="tip-btn" aria-label="ⓘ" aria-expanded="false">i</button><span class="tip-bub" hidden>${text}</span></span>`;
document.addEventListener("click", (e) => {
  const b = e.target.closest(".tip-btn");
  document.querySelectorAll(".tip-bub").forEach((x) => { if (!b || x !== b.nextElementSibling) { x.hidden = true; x.previousElementSibling?.setAttribute("aria-expanded", "false"); } });
  if (b) {
    const x = b.nextElementSibling; x.hidden = !x.hidden; b.setAttribute("aria-expanded", String(!x.hidden));
    // 不超出画面（或视窗）右边
    if (!x.hidden) { x.style.left = ""; const box = (b.closest("dialog") || document.documentElement).getBoundingClientRect(), r = x.getBoundingClientRect(), over = r.right - Math.min(box.right, innerWidth) + 12; if (over > 0) x.style.left = `${-10 - over / (parseFloat(getComputedStyle(document.documentElement).zoom) || 1)}px`; }
  }
});
const avatar = (emoji, color, cls = "", img = "") => img
  ? `<span class="avatar pic ${cls}" style="--c:${esc(color || "#2563eb")}"><img src="${esc(img)}" alt="" decoding="async"></span>`
  : `<span class="avatar ${cls}" style="--c:${esc(color || "#2563eb")}">${esc(emoji || "🙂")}</span>`;
// 选一张头像照片：裁成正方形（直的照片偏上面，比较不会切到头），缩到 256×256（大约 10–40 KB）
function pickAvatarPhoto() {
  return new Promise((resolve) => {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
    inp.onchange = () => {
      const f = inp.files?.[0]; if (!f) return resolve(null);
      const url = URL.createObjectURL(f), im = new Image();
      im.onload = () => {
        const w = im.naturalWidth, h = im.naturalHeight, m = Math.min(w, h), c = document.createElement("canvas");
        c.width = c.height = 256;
        c.getContext("2d").drawImage(im, (w - m) / 2, h > w ? (h - m) * 0.2 : (h - m) / 2, m, m, 0, 0, 256, 256);
        let d = c.toDataURL("image/webp", 0.85); if (!d.startsWith("data:image/webp")) d = c.toDataURL("image/jpeg", 0.85);
        URL.revokeObjectURL(url); resolve(d);
      };
      im.onerror = () => { URL.revokeObjectURL(url); toast(t("photo_bad"), true); resolve(null); };
      im.src = url;
    };
    inp.click();
  });
}
const untaggedEv = (e) => !e.template_id && !e.birthday_user_id && ymdIn(e.start) >= DASH_START;
