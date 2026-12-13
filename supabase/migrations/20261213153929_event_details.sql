-- 活动多了：地点、网址、自订提醒（跟 TimeTree 一样：活动前几分钟 / 小时 / 天 / 周）、附加文件
ALTER TABLE events ADD COLUMN IF NOT EXISTS location TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS url TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS reminders JSONB;  -- [{"n":1,"u":"day"}]；[] = 不提醒；NULL = 旧的设定（remind 开关：前一天 12:00）
CREATE TABLE IF NOT EXISTS event_files (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  blob_key TEXT NOT NULL,           -- 存在照片同一个私人 bucket（files/ 开头）
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  author TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS event_files_event_idx ON event_files (event_id);
ALTER TABLE event_files ENABLE ROW LEVEL SECURITY;
