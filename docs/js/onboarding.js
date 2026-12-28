// onboarding.js — 第一次登录的步骤 · First-login steps
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= 第一次登录的步骤 =================
const ob = { step: 0, emoji: null, color: null, photo: null, name: "", bm: "", bd: "", calMode: "create", calName: "", link: "" };
// 关掉 / 离开网页：不删帐号，也不清登录；下次打开从这里继续（真的不要了 → 按「返回登录」，或 1 小时后伺服器自动清掉）
function renderOnboarding() {
  if (SESSION.frozen) return;
  stopLoops(); helloNext = false;
  if (ob.step === 0 && !ob.emoji) {
    Object.assign(ob, { emoji: state.me.emoji || EMOJIS[Math.floor(Math.random() * 20)], color: state.me.color || PROFILE_COLORS[0], name: state.me.name || "", photo: state.me.avatar || null });
    const j = store.get("join"); if (j) { ob.calMode = "join"; ob.link = j; }
    if (state.cals.length) ob.calMode = "have";
  }
  const steps = [0, 1, 2, 3].map((i) => `<i class="${i <= ob.step ? "on" : ""}"></i>`).join("");
  const body = [
    () => `<h2 style="margin:0;text-align:center">${t("ob_look")}</h2>
      <div class="preview">${avEdit(ob.emoji, ob.color, ob.photo)}</div>
      <div class="emojis">${EMOJIS.map((e) => `<button type="button" class="emo" data-emo="${e}" aria-pressed="${e === ob.emoji}">${e}</button>`).join("")}</div>
      <div class="swatches" style="grid-template-columns:repeat(6,1fr)">${PROFILE_COLORS.map((c) => `<button type="button" class="sw" style="--c:${c}" data-col="${c}" aria-pressed="${c === ob.color}" aria-label="${c}"></button>`).join("")}</div>`,
    () => `<h2 style="margin:0;text-align:center">${t("ob_name")}</h2><div class="preview">${avatar(ob.emoji, ob.color, "lg", ob.photo)}</div>
      <input class="input" id="ob-name" maxlength="40" value="${esc(ob.name)}" autocomplete="name">`,
    () => `<h2 style="margin:0;text-align:center">${t("ob_bd")}${tip(t("ob_bd_note"))}</h2>
      <div class="bd-row">${bdSelects(ob.bm, ob.bd)}</div>
      `,
    () => `<h2 style="margin:0;text-align:center">${t("ob_cal")}</h2>
      ${ob.calMode === "have" ? "" : `<div class="choice"><button type="button" class="tpl-btn" data-cm="create" aria-pressed="${ob.calMode === "create"}">${t("create")}</button><button type="button" class="tpl-btn" data-cm="join" aria-pressed="${ob.calMode === "join"}">${t("join")}</button></div>
      ${ob.calMode === "create" ? `<div class="field"><label for="ob-cal">${t("cal_name")}</label><input class="input" id="ob-cal" maxlength="60" value="${esc(ob.calName || "The Legend Wedding")}"></div>`
        : `<div class="field"><label for="ob-link">${t("invite_link")}</label><input class="input" id="ob-link" value="${esc(ob.link)}"></div>`}`}`,
  ][ob.step]();
  $("#root").innerHTML = `<div class="gate"><div class="gate-card wide" id="ob">
    ${ob.step === 0 ? `<button type="button" class="linkish ob-out" data-ob="login">‹ ${t("back_login")}</button>` : ""}<div class="steps">${steps}</div>${body}<p class="err" id="ob-err"></p>
    <div class="row" style="justify-content:space-between">
      ${ob.step ? `<button type="button" class="btn ghost" data-ob="back">${t("back")}</button>` : "<span></span>"}
      <div class="row">${ob.step === 2 ? `<button type="button" class="btn ghost" data-ob="skip">${t("skip")}</button>` : ""}
      <button type="button" class="btn" data-ob="next">${ob.step === 3 ? t("done") : t("next")}</button></div>
    </div></div></div>`;
  const root = $("#ob");
  root.addEventListener("click", (e) => {
    if (e.target.closest(".av-edit")) return void avEditClick(e, (d) => { readOb(); ob.photo = d; chime("ok"); renderOnboarding(); }, () => { readOb(); ob.photo = null; renderOnboarding(); });
    const x = e.target.closest("[data-emo],[data-col],[data-cm],[data-ob]"); if (!x) return;
    readOb();
    if (x.dataset.emo) { ob.emoji = x.dataset.emo; chime("ok"); }
    if (x.dataset.col) ob.color = x.dataset.col;
    if (x.dataset.cm) ob.calMode = x.dataset.cm;
    if (x.dataset.ob === "back") ob.step--;
    // 第一步不想继续 → 回登录页（帐号已经建好，下次登录会从这里继续）
    if (x.dataset.ob === "login") return void confirmBox({ title: t("cf_cancel_signup"), text: t("cf_cancel_signup_t"), ok: t("cf_cancel_signup_ok"), no: t("keep_signup") }).then((y) => y && cancelSignup());
    if (x.dataset.ob === "skip") { ob.bm = ob.bd = ""; ob.step++; }
    if (x.dataset.ob === "next") return obNext();
    renderOnboarding();
  });
  root.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); readOb(); obNext(); } });
  setTimeout(() => $("#ob input")?.focus(), 50);
}
// 头像 + 铅笔：点一下 → 没有照片就直接选照片；有照片 → 小选单（换照片 / 移除照片）
const PEN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
const avEdit = (emoji, color, img, menu = true) => `<span class="av-edit"><button type="button" class="av-btn" data-avedit aria-label="${t("edit_photo")}">${avatar(emoji, color, "lg", img)}<span class="pen">${PEN}</span></button>${img && menu ? `<span class="av-menu" hidden><button type="button" data-avpick="up">${t("change_photo")}</button><button type="button" data-avpick="rm">${t("remove_photo")}</button></span>` : ""}</span>`;
const photoBtns = (has) => `<button type="button" class="btn sm" data-sphoto="up">${has ? t("change_photo") : t("upload_photo")}</button>${has ? `<button type="button" class="btn ghost sm" data-sphoto="rm">${t("remove_photo")}</button>` : ""}`;
async function avEditClick(e, onPick, onRemove) {
  const host = e.target.closest(".av-edit"), menu = host.querySelector(".av-menu"), pick = e.target.closest("[data-avpick]");
  if (!pick && menu) { menu.hidden = !menu.hidden; return; }
  if (menu) menu.hidden = true;
  if (pick?.dataset.avpick === "rm") return onRemove();
  const d = await pickAvatarPhoto(); if (d) onPick(d);
}
// 注册到一半按「返回登录」：直接删掉这个还没完成的帐号（Gmail 和密码都不算注册）→ 回登录页
async function cancelSignup() {
  let r;
  try { r = await api("/api/auth/me", { method: "DELETE" }); } // 帐号不同（409）→ api 会让这个分页停下来；登录失效（401）→ 回登录页
  catch (e) { if (e.status === 401) return; if (e.status === 400) return location.reload(); return fail(e); } // 400 = 已经完成注册 → 进入 App；其他：留在这里，可以再按
  if (r.ok !== true) { // 没有删：留在注册画面，钥匙和填写内容都在
    if (r.reason === "onboarded") return location.reload(); // 刚好在别的分页完成了 → 进入 App
    if (r.reason !== "has_calendar") return fail(new Error(t("signup_not_deleted"))); // 原因不明 → 不要说「已有日历」
    state.cals = (await api("/api/calendars").catch(() => ({}))).calendars || state.cals;
    if (state.cals.length) ob.calMode = "have";
    return fail(new Error(t("signup_has_cal")));
  }
  await clearDataCache(); clearOwnToken(); location.reload();
}
function bdSelects(m, d, id = "ob") {
  const days = m ? new Date(Date.UTC(2024, Number(m), 0)).getUTCDate() : 31;
  return `<select class="input" id="${id}-bm" aria-label="${t("month")}"><option value="">${t("month")}</option>${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${String(i + 1) === String(m) ? "selected" : ""}>${new Date(Date.UTC(2024, i, 1)).toLocaleDateString(loc(), { month: "long", timeZone: "UTC" })}</option>`).join("")}</select>
    <select class="input" id="${id}-bd" aria-label="${t("day")}"><option value="">${t("day")}</option>${Array.from({ length: days }, (_, i) => `<option value="${i + 1}" ${String(i + 1) === String(d) ? "selected" : ""}>${i + 1}</option>`).join("")}</select>`;
}
function readOb() {
  if ($("#ob-name")) ob.name = $("#ob-name").value.trim();
  if ($("#ob-bm")) { ob.bm = $("#ob-bm").value; ob.bd = $("#ob-bd").value; }
  if ($("#ob-cal")) ob.calName = $("#ob-cal").value.trim();
  if ($("#ob-link")) ob.link = $("#ob-link").value.trim();
}
async function obNext() {
  const err = (m) => { $("#ob-err").textContent = m; chime("bad"); };
  if (ob.step === 1 && !ob.name) return err(t("ob_name"));
  if (ob.step === 2 && !!ob.bm !== !!ob.bd) return err(t("ob_bd"));
  if (ob.step < 3) { ob.step++; return renderOnboarding(); }
  const btn = $('[data-ob="next"]'); btn.disabled = true;
  try {
    if (ob.calMode === "create") {
      const r = await api("/api/calendars", { method: "POST", body: { name: ob.calName || "The Legend Wedding" } });
      setCal(r.id);
    } else if (ob.calMode === "join") {
      const tok = (ob.link.match(/join=([\w-]+)/) || [])[1] || ob.link;
      const r = await api("/api/join", { method: "POST", body: { token: tok } });
      setCal(r.id); store.set("join", null);
    }
    state.me = { ...state.me, ...(await api("/api/auth/me", { method: "PATCH", body: {
      emoji: ob.emoji, color: ob.color, name: ob.name, birth_month: ob.bm ? Number(ob.bm) : null, birth_day: ob.bd ? Number(ob.bd) : null,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, lang, onboarded: true } })) };
    if (ob.photo?.startsWith("data:")) state.me = { ...state.me, ...(await api("/api/auth/me/avatar", { method: "PUT", body: { data: ob.photo } })) };
    else if (!ob.photo && state.me.avatar) state.me = { ...state.me, ...(await api("/api/auth/me/avatar", { method: "DELETE" })) };
    welcome();
  } catch (e) { err(e.message); btn.disabled = false; }
}
let helloNext = false; // 刚登录 → 进入 App 后显示欢迎（头像弹出来 + 彩色光点）
function welcome(p = ob, reboot = true) {
  const w = document.createElement("div");
  w.className = "welcome";
  const sparks = Array.from({ length: 26 }, (_, i) => {
    const a = (i / 26) * Math.PI * 2, r = 140 + Math.random() * 160;
    return `<i class="spark" style="--x:${Math.cos(a) * r}px;--y:${Math.sin(a) * r}px;background:${PROFILE_COLORS[i % PROFILE_COLORS.length]};animation-delay:${0.15 + Math.random() * 0.25}s"></i>`;
  }).join("");
  w.innerHTML = `${sparks}<div class="big">${avatar(p.emoji, p.color, "", p.photo)}<h2>${t("welcome", { name: p.name })}</h2></div>`;
  document.body.append(w);
  chime("note");
  if (reboot) setTimeout(() => boot(), 900);
  setTimeout(() => w.remove(), 2700);
}
