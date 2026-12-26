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
