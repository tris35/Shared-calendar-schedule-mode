// time.js — 时间（用自己的时区） · Dates and times in your own time zone
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 时间（用自己的时区） ----------------
// 时区跟着日历走（只有日历创建者可以改）
const tz = () => state.config?.timezone || state.me?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kuala_Lumpur";
const ymdIn = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: tz() });
const hmIn = (d) => new Date(d).toLocaleTimeString("en-GB", { timeZone: tz(), hour: "2-digit", minute: "2-digit", hour12: false });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(lang === "zh" ? "zh-CN" : "en-US", { timeZone: tz(), hour: "numeric", minute: "2-digit", hour12: true });
// 英文：星期后面加逗号，像 Google 日历「Sat, 5 Dec」
const fmtDay = (ymd, opts = { month: "short", day: "numeric", weekday: "short" }) => {
  const t = new Date(ymd + "T12:00:00Z").toLocaleDateString(loc(), { ...opts, timeZone: "UTC" });
  return lang === "zh" || !opts.weekday ? t : t.replace(/^([A-Za-z]{2,4})\.? (?=\d)/, "$1, ");
};
function tzOffset(ms) { // 这个时区比 UTC 快几毫秒
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz(), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}
function wallToIso(ymd, hm = "00:00") {
  const [y, m, d] = ymd.split("-").map(Number), [h, mi] = hm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let ms = guess - tzOffset(guess);
  ms = guess - tzOffset(ms);
  return new Date(ms).toISOString();
}
const addDays = (ymd, n) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return t("just_now");
  if (s < 3600) return t("min_ago", { n: Math.floor(s / 60) });
  if (s < 86400) return t("hr_ago", { n: Math.floor(s / 3600) });
  return fmtDay(ymdIn(iso), { month: "short", day: "numeric" }) + " " + fmtTime(iso);
}
