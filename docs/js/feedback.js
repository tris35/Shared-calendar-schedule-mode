// feedback.js — 意见回馈 · Feedback
// 右下角的小按钮：写问题或建议，可以附上这个画面的截图或照片；摇一摇手机 = 截图 + 打开回馈。
'use strict';

const FB_ICON = '<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/></svg>';
const fb = { shot: null, url: "" };

function startFeedback() {
  if (!$(".fb-btn")) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "fb-btn"; b.innerHTML = FB_ICON + `<span class="fb-word${lang === "zh" ? "" : " en"}">${t("fb_title")}</span>`;
    b.setAttribute("aria-label", t("fb_title")); b.title = t("fb_title");
    b.onclick = () => openFeedback();
    document.body.append(b);
  }
  startShake();
}
function stopFeedback() { $(".fb-btn")?.remove(); }

// ---------------- 截图：只拍现在的画面（不含回馈视窗和按钮） ----------------
let h2cLoading = null;
function loadH2c() {
  if (window.html2canvas) return Promise.resolve();
  return (h2cLoading ||= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "vendor/html2canvas-pro-1.5.11.min.js"; // 放在 App 里（MIT 授权），不靠外面的网站
    s.onload = res; s.onerror = () => { h2cLoading = null; rej(new Error(t("fb_shot_fail"))); };
    document.head.append(s);
  }));
}
async function takeShot() {
  await loadH2c();
  const hidden = $$(".fb-btn, #dlg2[open]"); hidden.forEach((x) => (x.style.visibility = "hidden"));
  try {
    const bg = getComputedStyle(document.body).backgroundColor, scale = Math.min(devicePixelRatio || 1, 2);
    const noAnim = (doc) => { const st = doc.createElement("style"); st.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}"; doc.head.append(st); };
    // 1) 后面的页面（不含视窗）
    const c = await window.html2canvas(document.body, {
      useCORS: true, logging: false, backgroundColor: bg && bg !== "rgba(0, 0, 0, 0)" ? bg : "#ffffff",
      x: scrollX, y: scrollY, width: innerWidth, height: innerHeight, windowWidth: innerWidth, windowHeight: innerHeight, scale,
      ignoreElements: (el) => el.tagName === "DIALOG", onclone: noAnim,
    });
    // 2) 打开的视窗（设置、活动…）：另外截视窗的卡片，贴在跟手机上一样的位置
    const ctx = c.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0); // 截图工具留下了「按滑动位置移动」的设定，要清掉，不然画的位置会偏
    for (const d of [...document.querySelectorAll("dialog[open]")].filter((x) => x.id !== "dlg2" && x.style.visibility !== "hidden")) {
      const card = d.firstElementChild; if (!card) continue;
      const r = card.getBoundingClientRect();
      const scrolls = [...card.querySelectorAll("*")].map((el, j) => [j, el.scrollTop]).filter(([, v]) => v > 0);
      card.dataset.shot = "1";
      try {
        const cc = await window.html2canvas(card, {
          useCORS: true, logging: false, backgroundColor: null, scale,
          onclone: (doc) => {
            noAnim(doc);
            const k = doc.querySelector('[data-shot="1"]'); if (!k) return;
            k.style.cssText += `;height:${r.height}px;max-height:none;width:${r.width}px`;
            const els = k.querySelectorAll("*"); // 视窗里滑到哪里，截图也在哪里
            for (const [j, v] of scrolls) if (els[j]) els[j].scrollTop = v;
          },
        });
        ctx.fillStyle = "rgba(2,6,16,.6)"; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(cc, r.left * scale, r.top * scale, r.width * scale, r.height * scale);
      } finally { delete card.dataset.shot; }
    }
    return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error(t("fb_shot_fail")))), "image/jpeg", 0.82));
  } finally { hidden.forEach((x) => (x.style.visibility = "")); }
}
function setShot(blob) {
  if (fb.url) URL.revokeObjectURL(fb.url);
  fb.shot = blob; fb.url = blob ? URL.createObjectURL(blob) : "";
}

// ---------------- 回馈视窗 ----------------
function openFeedback(shot = null) {
  setShot(shot);
  let text = "";
  const draw = () => showDlg("#dlg2", `<form class="dlg fb-dlg" id="fb-form" novalidate>
    <div class="dlg-head"><h2>${t("fb_title")}</h2><button type="button" class="icon-btn" data-close aria-label="${t("close")}">${ICON.x}</button></div>
    <div class="dlg-body">
      <textarea class="input" id="fb-text" rows="5" maxlength="4000" placeholder="${t("fb_ph")}" aria-label="${t("fb_title")}">${esc(text)}</textarea>
      ${fb.url ? `<div class="fb-shot"><img src="${fb.url}" alt="${t("fb_shot")}"><button type="button" class="icon-btn" id="fb-drop" aria-label="${t("delete")}">${ICON.x}</button></div>` : ""}
      <div class="fb-add">
        <button type="button" class="btn ghost sm" id="fb-cap">${t("fb_capture")}</button>
        <label class="btn ghost sm">${t("fb_pick")}<input type="file" id="fb-file" accept="image/jpeg,image/png,image/gif,image/webp" hidden></label>
        <span class="fb-types">${t("fb_types")}</span>
      </div>
      <p class="err" id="fb-err"></p>
    </div>
    <div class="dlg-foot"><button type="button" class="btn ghost" data-close>${t("cancel")}</button><button type="submit" class="btn" id="fb-send">${t("fb_send")}</button></div>
  </form>`, (d) => {
    const ta = $("#fb-text", d);
    ta.addEventListener("input", () => (text = ta.value));
    if (!fb.url) setTimeout(() => ta.focus(), 50);
    $("#fb-drop", d)?.addEventListener("click", () => { setShot(null); draw(); });
    $("#fb-file", d).addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) { setShot(f); draw(); } });
    $("#fb-cap", d).addEventListener("click", async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try { setShot(await takeShot()); draw(); } catch (er) { $("#fb-err", d).textContent = er.message; btn.disabled = false; }
    });
    $("#fb-form", d).addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!text.trim() && !fb.shot) { $("#fb-err", d).textContent = t("fb_empty"); ta.focus(); return; }
      const send = $("#fb-send", d); send.disabled = true;
      try {
        const fd = new FormData();
        fd.append("text", text.trim());
        fd.append("page", `${state.page || ""}${location.hash || ""}`);
        fd.append("device", `${navigator.userAgent} · ${innerWidth}×${innerHeight}`);
        if (fb.shot) fd.append("shot", fb.shot, fb.shot.type === "image/png" ? "screenshot.png" : "screenshot.jpg");
        await api("/api/feedback", { method: "POST", body: fd });
        setShot(null); d.close(); toast(t("fb_thanks")); chime("ok");
      } catch (er) { $("#fb-err", d).textContent = er.message; send.disabled = false; }
    });
  });
  draw();
}

// ---------------- 摇一摇：截图 + 打开回馈 ----------------
const needMotionAsk = () => typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function"; // iPhone 要先允许
const shakeSupported = () => typeof DeviceMotionEvent !== "undefined" && matchMedia("(pointer:coarse)").matches;
// 预设开；iPhone 要允许一次「动作」才收得到（不允许 = 关）
const shakeOn = () => (needMotionAsk() ? store.get("shake_fb") === "on" : store.get("shake_fb") !== "off");
let shakeBound = false, shakeHits = [], shakeBusy = false;
function onMotion(e) {
  if (!shakeOn() || shakeBusy || !SESSION.uid || SESSION.frozen || $("#dlg2[open]")) return;
  const a = e.accelerationIncludingGravity || e.acceleration; if (!a) return;
  const g = Math.sqrt((a.x || 0) ** 2 + (a.y || 0) ** 2 + (a.z || 0) ** 2);
  if (g < 25) return; // 用力摇才算（手机放着不动约 9.8）
  const now = Date.now();
  shakeHits = shakeHits.filter((x) => now - x < 1000); shakeHits.push(now);
  if (shakeHits.length < 3) return;
  shakeHits = []; shakeBusy = true;
  takeShot().catch(() => null).then((b) => { openFeedback(b); setTimeout(() => (shakeBusy = false), 1500); });
}
function startShake() {
  if (shakeBound || !shakeSupported() || store.get("shake_fb") === "off") return;
  shakeBound = true; addEventListener("devicemotion", onMotion);
  // 预设开：要先允许「动作」的手机（iPhone）→ 登录后第一次点画面时问一次
  if (needMotionAsk() && !store.get("shake_fb")) {
    const ask = () => {
      DeviceMotionEvent.requestPermission().then((r) => store.set("shake_fb", r === "granted" ? "on" : "off")).catch(() => {});
    };
    addEventListener("click", ask, { once: true, capture: true });
  }
}
// 设定里的开关
async function setShake(on) {
  if (on && needMotionAsk()) {
    const r = await DeviceMotionEvent.requestPermission().catch(() => "denied");
    if (r !== "granted") throw new Error(t("fb_motion_denied"));
  }
  store.set("shake_fb", on ? "on" : "off");
  if (on) startShake();
}
