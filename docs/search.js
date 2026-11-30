// 搜索：全部在网页里做（一个日历几千个活动以内）
// - 模糊：打错字、漏字、只打一部分都能找到；按相似度排序
// - 拼音：全拼（xuanlifu）、首字母（xlf）、混着打（xuanlf）都能对上中文
// - 回传对上的字的位置，用来高亮（拼音对上的中文字也算）

let py = null; // pinyin-pro（第一次搜索时才载入）
export function loadPinyin() {
  if (py || window.pinyinPro) { py ||= window.pinyinPro; return Promise.resolve(py); }
  return new Promise((ok) => {
    const s = document.createElement("script");
    s.src = "vendor/pinyin-pro.js?v=1";
    s.onload = () => { py = window.pinyinPro || null; ok(py); };
    s.onerror = () => ok(null); // 载入失败：没有拼音，其他照常
    document.head.append(s);
  });
}

const ZH = /[㐀-鿿]/;
const SKIP = /[\s·•\-_/\\|,，.。:：;；!！?？'"“”‘’()（）【】\[\]{}<>《》&+~#@*]/;

// 每个字一格：原字（小写）、是不是中文、全拼、首字母
function units(text) {
  const chars = Array.from(String(text || ""));
  let pys = null;
  if (py && chars.some((c) => ZH.test(c))) {
    try { pys = py.pinyin(text, { toneType: "none", type: "array", nonZh: "spaced", v: true }); } catch { pys = null; }
    if (pys && pys.length !== chars.length) pys = null; // 对不齐（例如表情符号）→ 一个字一个字算
  }
  return chars.map((c, i) => {
    const zh = ZH.test(c);
    let p = "";
    if (zh && py) p = String((pys ? pys[i] : py.pinyin(c, { toneType: "none", v: true })) || "").toLowerCase().replace(/[^a-z]/g, "");
    return { c: c.toLowerCase(), i, zh, p, f: p[0] || "", skip: SKIP.test(c) };
  });
}

/** 建立索引：每个活动的标题拆成一格一格（含拼音）；备注只做普通比对 */
export function buildIndex(events) {
  return events.map((e) => {
    const u = units(e.title);
    const keep = u.filter((x) => !x.skip);
    return { e, u: keep, flat: keep.map((x) => x.c).join(""), notes: String(e.notes || "").toLowerCase() };
  });
}

const normQ = (q) => Array.from(String(q || "").toLowerCase()).filter((c) => !SKIP.test(c)).join("");

// 1) 连续出现（忽略空格符号）
function exact(it, q) {
  const k = it.flat.indexOf(q);
  if (k < 0) return null;
  const n = Array.from(q).length, flatChars = Array.from(it.flat);
  const start = Array.from(it.flat.slice(0, k)).length;
  const hits = it.u.slice(start, start + n).map((x) => x.i);
  return { score: 100 + (start === 0 ? 8 : 0) + Math.round((n / Math.max(1, flatChars.length)) * 10), hits };
}

// 2) 漏字：打的字按顺序都在标题里（中间可以隔开），隔得越少分数越高
function subseq(it, q) {
  const qs = Array.from(q);
  if (qs.length < 2) return null;
  const hits = [];
  let j = 0, gaps = 0, last = -1;
  for (let k = 0; k < it.u.length && j < qs.length; k++) {
    if (it.u[k].c === qs[j]) { if (last >= 0) gaps += k - last - 1; last = k; hits.push(it.u[k].i); j++; }
  }
  if (j < qs.length) return null;
  return { score: Math.max(40, 75 - gaps * 3), hits };
}

// 3) 打错字：标题里有一段和打的字只差 1～2 个字（加、少、换）
function typo(it, q) {
  const qs = Array.from(q), n = qs.length;
  if (n < 3) return null;
  const maxD = n >= 7 ? 2 : 1;
  const t = it.u.map((x) => x.c), m = t.length;
  if (!m) return null;
  // Sellers：在标题任何位置开始的近似比对
  let prev = new Array(m + 1).fill(0), best = { d: Infinity, end: -1 };
  let prevStart = new Array(m + 1).fill(0).map((_, j) => j);
  let prev2 = null, prev2Start = null;
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1), curStart = new Array(m + 1);
    cur[0] = i; curStart[0] = 0;
    for (let j = 1; j <= m; j++) {
      const sub = prev[j - 1] + (qs[i - 1] === t[j - 1] ? 0 : 1), del = prev[j] + 1, ins = cur[j - 1] + 1;
      if (sub <= del && sub <= ins) { cur[j] = sub; curStart[j] = prevStart[j - 1]; }
      else if (del <= ins) { cur[j] = del; curStart[j] = prevStart[j]; }
      else { cur[j] = ins; curStart[j] = curStart[j - 1]; }
      // 两个字打反（例如 estehr）也只算错一次
      if (prev2 && j > 1 && qs[i - 1] === t[j - 2] && qs[i - 2] === t[j - 1] && prev2[j - 2] + 1 < cur[j]) { cur[j] = prev2[j - 2] + 1; curStart[j] = prev2Start[j - 2]; }
    }
    prev2 = prev; prev2Start = prevStart;
    prev = cur; prevStart = curStart;
  }
  for (let j = 1; j <= m; j++) if (prev[j] < best.d) best = { d: prev[j], end: j, start: prevStart[j] };
  if (best.d > maxD) return null;
  const hits = [];
  const qset = new Set(qs);
  for (let k = best.start; k < best.end; k++) if (qset.has(t[k])) hits.push(it.u[k].i);
  return { score: 60 - best.d * 12, hits };
}

// 4) 拼音：从某个字开始，连续几个字，每个中文字可以用全拼、全拼的开头（只限最后一个字）或首字母；非中文字要一样
function pinyinMatch(it, q) {
  if (!py || !/[a-z]/.test(q) || !it.u.some((x) => x.zh)) return null;
  const u = it.u;
  let best = null;
  const memo = new Map();
  // 从第 k 个字、q 的第 p 个字母开始，能不能对完；回传 [对上的字数, 用了几次首字母]
  const go = (k, p) => {
    if (p === q.length) return { n: 0, firsts: 0 };
    if (k >= u.length) return null;
    const key = k * 64 + p;
    if (memo.has(key)) return memo.get(key);
    const x = u[k];
    let r = null;
    const take = (len, first) => { const s = go(k + 1, p + len); if (s && (!r || s.firsts + first < r.firsts)) r = { n: s.n + 1, firsts: s.firsts + first }; };
    if (x.zh && x.p) {
      if (q.startsWith(x.p, p)) take(x.p.length, 0);
      else {
        const rest = q.slice(p);
        if (rest.length < x.p.length && x.p.startsWith(rest) && rest.length > 1) take(rest.length, 0); // 最后一个字只打了一半
      }
      if (q[p] === x.f) take(1, 1);
      if (q[p] === x.c) take(1, 0); // 中文字直接打出来（例如「选lf」）
    } else if (q[p] === x.c) take(1, 0);
    memo.set(key, r);
    return r;
  };
  for (let k = 0; k < u.length; k++) {
    memo.clear();
    const r = go(k, 0);
    if (r && r.n && u.slice(k, k + r.n).some((x) => x.zh)) {
      const score = 90 - Math.min(15, r.firsts * 2) + (k === 0 ? 5 : 0);
      if (!best || score > best.score) best = { score, hits: u.slice(k, k + r.n).map((x) => x.i) };
    }
  }
  if (best) return best;
  // 首字母（可以隔开），例如 xlf 对「选 礼服」
  const qs = Array.from(q), hits = [];
  let j = 0;
  for (const x of u) { if (j < qs.length && (x.zh ? x.f : x.c) === qs[j]) { hits.push(x.i); j++; } }
  return j === qs.length && qs.length >= 2 ? { score: 55, hits } : null;
}

/** 搜索：回传 [{ e, score, hits(标题第几个字), note(备注里对上的位置) }]，最像的在前面 */
export function search(index, rawQ, limit = 100) {
  const q = normQ(rawQ);
  if (!q) return [];
  const now = Date.now(), out = [];
  for (const it of index) {
    let m = exact(it, q) || pinyinMatch(it, q) || subseq(it, q) || typo(it, q);
    let note = null;
    const nk = it.notes.indexOf(String(rawQ).trim().toLowerCase());
    if (nk >= 0) { note = { at: nk, len: String(rawQ).trim().length }; if (!m) m = { score: 30, hits: [] }; }
    if (m) out.push({ e: it.e, score: m.score, hits: m.hits, note });
  }
  out.sort((a, b) => b.score - a.score || Math.abs(Date.parse(a.e.start) - now) - Math.abs(Date.parse(b.e.start) - now));
  return out.slice(0, limit);
}

/** 把对上的字加上 <mark>（文字先跳脱） */
export function highlight(text, hits, esc) {
  const set = new Set(hits || []);
  if (!set.size) return esc(text);
  let html = "", open = false;
  Array.from(String(text || "")).forEach((c, i) => {
    const on = set.has(i);
    if (on && !open) { html += "<mark>"; open = true; }
    if (!on && open) { html += "</mark>"; open = false; }
    html += esc(c);
  });
  return html + (open ? "</mark>" : "");
}
/** 备注里对上的那一小段（前后留一点字），关键词高亮 */
export function noteSnippet(notes, note, esc) {
  const s = String(notes || "").replace(/\s+/g, " ");
  const flat = String(notes || "").toLowerCase().replace(/\s+/g, " ");
  const at = flat.indexOf(String(notes || "").toLowerCase().slice(note.at, note.at + note.len).replace(/\s+/g, " "));
  const k = at >= 0 ? at : 0, from = Math.max(0, k - 18), to = Math.min(s.length, k + note.len + 30);
  return `${from > 0 ? "…" : ""}${esc(s.slice(from, k))}<mark>${esc(s.slice(k, k + note.len))}</mark>${esc(s.slice(k + note.len, to))}${to < s.length ? "…" : ""}`;
}
