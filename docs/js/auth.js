// auth.js — 登录 / 注册 / 忘记密码 · Log in, sign up, forgot password
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= 登录 / 注册 / 忘记密码 =================
// 密码栏：右边有眼睛，可以显示 / 隐藏
const pwBox = (ac, ph = "") => `<div class="pw-wrap"><input class="input" id="a-pw" type="password" autocomplete="${ac}" placeholder="${ph}">
  <button type="button" class="eye" data-eye aria-label="${t("show_pw")}" title="${t("show_pw")}" aria-pressed="false">${ICON.eye}</button></div>`;
function renderAuth(mode, msg = "") {
  if (typeof stopFeedback === "function") stopFeedback();
  stopLoops();
  const email = store.get("last-email") || "";
  const card = {
    login: `<div class="field"><label for="a-email">${t("email")}</label><input class="input" id="a-email" type="email" inputmode="email" autocomplete="username email" autocapitalize="off" spellcheck="false" value="${esc(email)}"><p class="f-msg" id="m-email" hidden></p></div>
      <div class="field"><label for="a-pw">${t("password")}</label>${pwBox("current-password")}<p class="f-msg" id="m-pw" hidden></p></div>
      <p class="err" id="a-err">${esc(msg)}</p>
      <button class="btn" data-a="login">${t("login")}</button>
      <button class="linkish" data-mode="forgot">${t("forgot")}</button>
      <button class="linkish" data-mode="signup">${t("no_acct")}</button>`,
    signup: `<div class="field"><label for="a-email">${t("email")}</label><input class="input" id="a-email" type="email" inputmode="email" autocomplete="username email" autocapitalize="off" spellcheck="false" value="${esc(email)}"><p class="f-msg" id="m-email" hidden></p></div>
      <div class="field"><label for="a-pw">${t("password")}</label>${pwBox("new-password", t("pw_rule"))}<p class="f-msg" id="m-pw" hidden></p></div>
      <p class="err" id="a-err">${esc(msg)}</p>
      <button class="btn" data-a="signup">${t("signup")}</button>
      <button class="linkish" data-mode="login">${t("have_acct")}</button>`,
    forgot: `<div class="field"><label for="a-email">${t("email")}</label><input class="input" id="a-email" type="email" inputmode="email" autocomplete="username email" autocapitalize="off" spellcheck="false" value="${esc(email)}"><p class="f-msg" id="m-email" hidden></p></div>
      <p class="err" id="a-err">${esc(msg)}</p>
      <button class="btn" data-a="forgot">${t("send_code")}</button>
      <button class="linkish" data-mode="login">${t("back")}</button>`,
    reset: `<div class="field"><label for="a-code">${t("code")}</label><input class="input" id="a-code" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="6"><p class="f-msg" id="m-code" hidden></p></div>
      <div class="field"><label for="a-pw">${t("new_pw")}</label>${pwBox("new-password", t("pw_rule"))}<p class="f-msg" id="m-pw" hidden></p></div>
      <p class="err" id="a-err">${esc(msg)}</p>
      <button class="btn" data-a="reset">${t("reset")}</button>
      <button class="linkish" data-mode="login">${t("back")}</button>`,
  }[mode];
  $("#root").innerHTML = `<div class="gate"><form class="gate-card" id="auth" novalidate>
    <div class="gate-logo">${LOGO_RINGS.replace('class="logo-rings"', 'class="logo-rings gate-rings"')}<div class="gate-name">THE LEGEND<br>WEDDING</div></div>
    <div class="seg" role="group" style="align-self:center">${Object.entries(LANGS).map(([k, v]) => `<button type="button" data-lang="${k}" aria-pressed="${k === lang}">${v}</button>`).join("")}</div>
    ${card}</form></div>`;
  const f = $("#auth");
  f.addEventListener("click", (e) => {
    const eye = e.target.closest("[data-eye]");
    if (eye) {
      e.preventDefault();
      const inp = $("#a-pw"), show = inp.type === "password";
      inp.type = show ? "text" : "password";
      eye.innerHTML = show ? ICON.eyeOff : ICON.eye; eye.setAttribute("aria-pressed", String(show));
      eye.setAttribute("aria-label", t(show ? "hide_pw" : "show_pw")); eye.title = t(show ? "hide_pw" : "show_pw");
      inp.focus(); return;
    }
    const m = e.target.closest("[data-mode]"); if (m) { e.preventDefault(); keepEmail(); renderAuth(m.dataset.mode); return; }
    const l = e.target.closest("[data-lang]"); if (l) { e.preventDefault(); lang = l.dataset.lang; store.set("lang", lang); keepEmail(); renderAuth(mode); }
  });
  f.addEventListener("submit", (e) => { e.preventDefault(); authSubmit(mode); });
  f.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); authSubmit(mode); } });
  $("button[data-a]", f).addEventListener("click", (e) => { e.preventDefault(); authSubmit(mode); });
  // 实时检查：离开输入框时检查，改对了马上消失
  const chk = {
    email: () => { const v = $("#a-email")?.value.trim() || ""; return EMAIL_RE.test(v.toLowerCase()) ? "" : t("bad_email"); },
    pw: () => (mode === "signup" || mode === "reset") ? (passwordOk($("#a-pw")?.value || "") ? "" : t("pw_rule")) : ($("#a-pw")?.value ? "" : t("need_pw")),
    code: () => (/^\d{4,6}$/.test($("#a-code")?.value.trim() || "") ? "" : t("need_code")),
  };
  for (const [k, id] of [["email", "#a-email"], ["pw", "#a-pw"], ["code", "#a-code"]]) {
    const inp = $(id, f), msg = $(`#m-${k}`, f); if (!inp || !msg) continue;
    inp.addEventListener("blur", (e) => { if (e.relatedTarget?.closest?.("[data-eye],[data-mode],[data-lang]")) return; if (inp.value) fieldMsg(inp, msg, chk[k]()); });
    inp.addEventListener("input", () => { if (!msg.hidden && !chk[k]()) fieldMsg(inp, msg, ""); });
  }
  f.authChk = chk;
  if (!PHONE()) setTimeout(() => ($("#a-email", f)?.value ? $("#a-pw, #a-code", f) : $("#a-email", f))?.focus(), 50); // 手机不自动跳键盘
}
const keepEmail = () => { const v = $("#a-email")?.value; if (v != null) store.set("last-email", v.trim()); };
async function authSubmit(mode) {
  const err = (m) => { $("#a-err").textContent = m; chime("bad"); };
  const btn = $("button[data-a]");
  if (btn.disabled) return; // 同一个请求不发两次
  const email = ($("#a-email")?.value ?? store.get("last-email") ?? "").trim().toLowerCase();
  const pw = $("#a-pw")?.value || "";
  $("#a-err").textContent = "";
  // 检查每一格，错误放在那一格下面，跳到第一个错的
  const chk = $("#auth")?.authChk;
  if (chk) {
    const bad = [["email", "#a-email"], ["code", "#a-code"], ["pw", "#a-pw"]].filter(([k, id]) => $(id) && $(`#m-${k}`)).map(([k, id]) => { const m = chk[k](); fieldMsg($(id), $(`#m-${k}`), m); return m ? $(id) : null; }).filter(Boolean);
    if (bad.length) { chime("bad"); return focusFirst(bad[0]); }
  }
  setBusy([btn], true);
  try {
    store.set("last-email", email);
    if (mode === "forgot") { await api("/api/auth/forgot", { method: "POST", body: { email } }); toast(t("code_sent")); return renderAuth("reset"); }
    const body = mode === "reset" ? { email, code: $("#a-code").value.trim(), password: pw } : { email, password: pw, name: email.split("@")[0], lang };
    const r = await api(`/api/auth/${mode}`, { method: "POST", body });
    store.set("token", r.token);
    helloNext = mode === "login";
    boot();
  } catch (e) { err(e.message); } finally { if (document.contains(btn)) setBusy([btn], false); }
}
