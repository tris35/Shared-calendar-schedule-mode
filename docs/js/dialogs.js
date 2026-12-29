// dialogs.js — 表单小工具、对话框 · Form helpers and dialogs
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 表单小工具 ----------------
// 提交中：按钮转圈、不能再按（文字保留）；结束后恢复
function setBusy(btns, on) {
  for (const b of btns) { if (!b) continue; b.disabled = on; if (on) b.setAttribute("aria-busy", "true"); else b.removeAttribute("aria-busy"); }
}
// 错误显示在那一格下面；msg 空 = 清掉
function fieldMsg(input, msgEl, msg) {
  if (msgEl) { msgEl.textContent = msg || ""; msgEl.hidden = !msg; }
  if (input) { if (msg) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid"); }
}
// 跳到第一个错的地方
function focusFirst(el) {
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => el.focus({ preventScroll: true }), 250);
}
// 关掉弹窗：活动表单先存草稿；从详情页关掉 → 回到原来的清单
document.getElementById("dlg")?.addEventListener("close", () => {
  if (form && document.getElementById("ev-form") && !form.discarded) saveDraftNow();
  const back = dlgBack; dlgBack = null;
  if (back) setTimeout(back, 0);
});

// ---------------- 对话框 ----------------
function showDlg(sel, html, wire) {
  const d = $(sel);
  d.innerHTML = html;
  d.classList.remove("search-dlg");
  // 活动表单：留言没发送 → 不让关；填了 / 改了东西 → 先问「要放弃吗？」
  // 只有关的是活动表单本身才检查（别的视窗，例如一天的视窗，直接关）
  const tryClose = async () => {
    if (!$("#ev-form", d)) return d.close();
    if (typeof unsentPost === "function" && unsentPost()) return;
    if (typeof confirmDiscard === "function" && !(await confirmDiscard())) return;
    d.close();
  };
  d.onclick = (e) => { if (e.target === d || e.target.closest("[data-close]")) tryClose(); };
  d.oncancel = (e) => { if ($("#ev-form", d)) { e.preventDefault(); tryClose(); } };
  wire?.(d);
  // 只有第一次打开时有动画（之后重画内容不会闪）
  if (!d.open) { d.firstElementChild?.classList.add("anim"); d.showModal(); }
  return d;
}

// ---------------- 手机的「返回」键 ----------------
// 有视窗打开 → 关最上面的视窗（跟按 ✕ 一样，活动表单会先问要不要放弃）；没有视窗 → 交给手机（离开 App）
const dlgStack = [];
new MutationObserver(() => {
  for (const d of document.querySelectorAll("dialog")) {
    const i = dlgStack.indexOf(d);
    if (d.open && i < 0) dlgStack.push(d);
    if (!d.open && i >= 0) dlgStack.splice(i, 1);
  }
  backGuard();
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });

/** 按了返回：关掉了视窗 → true；没有视窗可以关 → false */
function appBack() {
  const d = dlgStack[dlgStack.length - 1];
  if (!d || !d.open) return false;
  const ev = new Event("cancel", { cancelable: true });
  d.dispatchEvent(ev);
  if (!ev.defaultPrevented) d.close();
  return true;
}
window.appBack = appBack;

// 网页版（手机浏览器 / 加到主画面）：视窗打开时多放一格「上一页」，按返回就只关视窗
let guarded = false, dropping = false;
function backGuard() {
  if (window.Capacitor?.isNativePlatform?.()) return; // APK 由手机那边处理
  const any = dlgStack.length > 0;
  if (any && !guarded) { history.pushState({ dlgGuard: 1 }, ""); guarded = true; }
  else if (!any && guarded && history.state?.dlgGuard) { guarded = false; dropping = true; history.back(); }
  else if (!any) guarded = false;
}
addEventListener("popstate", () => {
  if (dropping) { dropping = false; return; }
  if (!guarded) return;
  guarded = false;
  appBack();
  setTimeout(backGuard, 0); // 还有视窗（或活动表单问「要放弃吗」没关）→ 再放一格
});
