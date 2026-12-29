// utils.js — 小工具 · Small helpers ($, esc, storage)
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 小工具 ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
// 地点 → Google 地图网址：贴的是网址（例如 Google 地图分享连结）就直接用；文字就用 Google 地图搜寻；空的 → 打开 Google 地图
const isLinkLoc = (loc) => /^https?:\/\/\S+$/i.test(String(loc || "").trim());
const mapHref = (loc) => { const v = String(loc || "").trim(); return isLinkLoc(v) ? v : v ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v)}` : "https://www.google.com/maps"; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
const API_BASE = String(window.APP_CONFIG?.apiBase || "").replace(/\/$/, "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const passwordOk = (pw) => pw.length >= 6 && /[^\p{L}\p{N}\s]/u.test(pw);
const DASH_START = "2026-12-01"; // 10、11 月是固定数据，从 12 月开始才算行程

/** 日期 / 时间那种一定要一行的字：放不下就把那一行的字缩小到刚好放得下（不换行、不用 …），最小 10px */
function fitText(root, sel) {
  if (!root) return;
  for (const el of root.querySelectorAll(sel)) {
    el.style.fontSize = "";
    let fs = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > el.clientWidth + 1 && fs > 10) { fs -= 0.5; el.style.fontSize = fs + "px"; }
  }
}
