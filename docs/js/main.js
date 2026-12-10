// main.js — 背景工作、启动 App · Background jobs and app start (loads last)
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ================= 背景工作：Google 读回、通知 =================
let loops = [];
function startLoops() {
  stopLoops();
  const pull = async () => {
    if (!state.me?.google) return;
    try { const r = await api("/api/google/pull", { method: "POST", body: {} }); if (r.created || r.updated || r.deleted) refreshCalendar(); } catch {}
  };
  pollNotes(); pull();
  loops.push(setInterval(pollNotes, 30000), setInterval(pull, 60000), setInterval(refreshAgo, 60000));
}
// 「几分钟前」每分钟更新一次（最新动态、通知铃铛）
function refreshAgo() { document.querySelectorAll(".act-when[data-t]").forEach((el) => { el.textContent = ago(el.dataset.t); }); }
function stopLoops() { loops.forEach(clearInterval); loops = []; }
document.addEventListener("visibilitychange", () => { if (!document.hidden && state.me && loops.length) pollNotes(); });

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
boot();
