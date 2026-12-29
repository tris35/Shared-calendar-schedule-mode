// time.js — 时间（用自己的时区） · Dates and times in your own time zone
// 网站的程式按 index.html 里的顺序载入，大家共用同一个范围（不是 ES module）。
'use strict';

// ---------------- 时间（用自己的时区） ----------------
// 时区跟着日历走（只有日历创建者可以改）
const tz = () => state.config?.timezone || state.me?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kuala_Lumpur";
// 不给 zone = 日历的时区；给了（活动自己的时区，例如 America/New_York）就用那个
const ymdIn = (d, zone) => new Date(d).toLocaleDateString("en-CA", { timeZone: zone || tz() });
const hmIn = (d, zone) => new Date(d).toLocaleTimeString("en-GB", { timeZone: zone || tz(), hour: "2-digit", minute: "2-digit", hour12: false });
const fmtTime = (iso, zone) => new Date(iso).toLocaleTimeString(lang === "zh" ? "zh-CN" : "en-US", { timeZone: zone || tz(), hour: "numeric", minute: "2-digit", hour12: true });
// 英文：星期后面加逗号，像 Google 日历「Sat, 5 Dec」
const fmtDay = (ymd, opts = { month: "short", day: "numeric", weekday: "short" }) => {
  const t = new Date(ymd + "T12:00:00Z").toLocaleDateString(loc(), { ...opts, timeZone: "UTC" });
  return lang === "zh" || !opts.weekday ? t : t.replace(/^([A-Za-z]{2,4})\.? (?=\d)/, "$1, ");
};
function tzOffset(ms, zone) { // 这个时区比 UTC 快几毫秒
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone || tz(), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}
function wallToIso(ymd, hm = "00:00", zone) {
  const [y, m, d] = ymd.split("-").map(Number), [h, mi] = hm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let ms = guess - tzOffset(guess, zone);
  ms = guess - tzOffset(ms, zone);
  return new Date(ms).toISOString();
}
const addDays = (ymd, n) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return t("just_now");
  if (s < 3600) return t("min_ago", { n: Math.floor(s / 60) });
  if (s < 86400) return t("hr_ago", { n: Math.floor(s / 3600) });
  // 超过一天：只写日期（短一点才放得下）；完整时间放在 title（按住看得到）
  const thisYear = new Date(iso).getFullYear() === new Date().getFullYear();
  return fmtDay(ymdIn(iso), thisYear ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" });
}
/** 「几小时前」的完整时间（按住时显示） */
function agoFull(iso) { return fmtDay(ymdIn(iso), { year: "numeric", month: "short", day: "numeric" }) + " " + fmtTime(iso); }

// ---------------- 时区（活动可以绑定时区） ----------------
const TZ_CITIES = [
  ["Asia/Kuala_Lumpur", "吉隆坡", "Kuala Lumpur"], ["Asia/Singapore", "新加坡", "Singapore"], ["Asia/Shanghai", "上海", "Shanghai"], ["Asia/Hong_Kong", "香港", "Hong Kong"],
  ["Asia/Taipei", "台北", "Taipei"], ["Asia/Tokyo", "东京", "Tokyo"], ["Asia/Seoul", "首尔", "Seoul"], ["Asia/Bangkok", "曼谷", "Bangkok"], ["Asia/Jakarta", "雅加达", "Jakarta"],
  ["Asia/Manila", "马尼拉", "Manila"], ["Asia/Ho_Chi_Minh", "胡志明市", "Ho Chi Minh City"], ["Asia/Kolkata", "印度", "India"], ["Asia/Dubai", "迪拜", "Dubai"],
  ["Europe/London", "伦敦", "London"], ["Europe/Paris", "巴黎", "Paris"], ["Europe/Berlin", "柏林", "Berlin"], ["Europe/Amsterdam", "阿姆斯特丹", "Amsterdam"], ["Europe/Moscow", "莫斯科", "Moscow"],
  ["America/New_York", "纽约", "New York"], ["America/Chicago", "芝加哥", "Chicago"], ["America/Denver", "丹佛", "Denver"], ["America/Los_Angeles", "洛杉矶", "Los Angeles"],
  ["America/Toronto", "多伦多", "Toronto"], ["America/Vancouver", "温哥华", "Vancouver"], ["Australia/Sydney", "悉尼", "Sydney"], ["Australia/Melbourne", "墨尔本", "Melbourne"],
  ["Australia/Perth", "珀斯", "Perth"], ["Pacific/Auckland", "奥克兰", "Auckland"],
];
const tzCity = (z) => { const c = TZ_CITIES.find((x) => x[0] === z); return c ? c[lang === "zh" ? 1 : 2] : String(z || "").split("/").pop().replace(/_/g, " "); };
const tzGmt = (z, at = Date.now()) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: z, timeZoneName: "shortOffset" }).formatToParts(new Date(at)).find((p) => p.type === "timeZoneName")?.value || ""; } catch { return ""; } };
const tzLabel = (z, at) => `${tzCity(z)}（${tzGmt(z, at)}）`;
