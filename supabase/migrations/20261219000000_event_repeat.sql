-- 重复活动：一组重复规则（event_series）+ 每一次都是一个普通活动（events.series_id / series_date）
-- 排程每 30 分钟检查一次，补上还没有的活动（每天重复 90 天、每周 / 每月 2 年、每年 3 年）；每一个照常同步到 Google
CREATE TABLE IF NOT EXISTS event_series (
  id SERIAL PRIMARY KEY,
  calendar_id INTEGER REFERENCES calendars(id) ON DELETE CASCADE,
  freq TEXT NOT NULL CHECK (freq IN ('daily', 'weekly', 'monthly', 'yearly')),
  every INTEGER NOT NULL DEFAULT 1 CHECK (every BETWEEN 1 AND 99),
  weekdays SMALLINT[],                 -- 每周：0 = 星期日 … 6 = 星期六；NULL = 第一天那个星期几
  monthly_by TEXT CHECK (monthly_by IS NULL OR monthly_by IN ('date', 'nth')), -- 每月：指定日期 / 星期和周（跟 TimeTree 一样）
  monthdays SMALLINT[],                -- 每月指定日期：1 … 31；NULL = 第一天那个日期
  nth JSONB,                           -- 每月星期和周：[[1, 0], [-1, 5]] = 第 1 个星期日、最后一个星期五；NULL = 第一天那样
  first_date DATE NOT NULL,
  until_date DATE,                     -- NULL = 永远
  exdates DATE[] NOT NULL DEFAULT '{}',-- 只删掉其中一次的日期（不会再补回来）
  tpl JSONB NOT NULL,                  -- 新补上的活动照这个建立（标题、时间、标签、备注…）
  generated_to DATE,                   -- 已经建立到哪一天
  created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE events ADD COLUMN IF NOT EXISTS series_id INTEGER REFERENCES event_series(id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS series_date DATE;  -- 这一次原本是哪一天（当地日期）
CREATE INDEX IF NOT EXISTS events_series_idx ON events (series_id, series_date) WHERE series_id IS NOT NULL;
ALTER TABLE event_series ENABLE ROW LEVEL SECURITY;
