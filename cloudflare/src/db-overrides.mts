// ---------- 有时区计算的查询（SQLite 没有时区，在程式里算） ----------
const localYmd = (iso: string, tz: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
const localMidnightUtc = (ymd: string, tz: string) => {
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  const off = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
  };
  const guess = wall - off(wall);
  return new Date(wall - off(guess)).toISOString();
};

/** Dashboard 要的行程（从 fromDate 开始；date = 当地日期；负责人 = 活动上选的 Person in charge） */
export async function dashEvents(calendarId: number, fromDate: string, tz: string) {
  const rows = await q(`SELECT e.id, e.start, e.title, e.template_id, e.brand, e.soft, e.sales_type, u.name AS person, e.dash_excluded AS excluded
    FROM events e LEFT JOIN users u ON u.id = e.person_id
    WHERE e.calendar_id = $1 AND e.deleted_at IS NULL AND e.start >= $2
    ORDER BY e.start`, [calendarId, localMidnightUtc(fromDate, tz)]);
  return rows.map((r: any) => ({ id: r.id, date: localYmd(r.start, tz), title: r.title, template_id: r.template_id, brand: r.brand, soft: r.soft,
    sales_type: r.sales_type, person: r.person, excluded: r.excluded }));
}

/** 每个人的生日：补上今年和明年的生日行程 */
export async function ensureBirthdays(tz: string, labelFor: (calendarId: number) => { id: string; color: string } | null, userId?: number) {
  const people = await q(`SELECT u.id, u.name, u.birth_month, u.birth_day, cm.calendar_id FROM users u JOIN calendar_members cm ON cm.user_id = u.id
    WHERE u.removed_at IS NULL AND u.birth_month IS NOT NULL AND u.birth_day IS NOT NULL AND ($1::int IS NULL OR u.id = $1)`, [userId ?? null]);
  const year = Number(new Date().toLocaleDateString("en-CA", { timeZone: tz }).slice(0, 4));
  const made: number[] = [];
  const dayAgo = Date.now() - 86400_000;
  for (const p of people) {
    const lab = labelFor(p.calendar_id);
    const have = new Set((await q(`SELECT start FROM events WHERE calendar_id = $1 AND birthday_user_id = $2`, [p.calendar_id, p.id]))
      .map((e: any) => localYmd(e.start, tz).slice(0, 4)));
    for (const y of [year, year + 1]) {
      // 2 月 29 日：不是闰年就放 2 月 28 日
      const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      const day = p.birth_month === 2 && p.birth_day === 29 && !leap ? 28 : p.birth_day;
      const start = localMidnightUtc(`${y}-${String(p.birth_month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, tz);
      if (Date.parse(start) < dayAgo || have.has(String(y))) continue;
      const r = await q(`INSERT INTO events (title, start, all_day, remind, created_by, created_by_id, calendar_id, birthday_user_id, template_id, label, label_id)
        VALUES ($1, $2, TRUE, TRUE, $3, $4, $5, $4, 'normal', $6, $7) ON CONFLICT DO NOTHING RETURNING id`,
        [`🎂 ${p.name}`, start, p.name, p.id, p.calendar_id, lab?.color ?? null, lab?.id ?? null]);
      if (r[0]) { made.push(r[0].id); await logEvent(r[0].id, p.name, "created"); }
    }
  }
  return made;
}
