-- 要从 Google 删掉、但还没删成功的活动（例如 Google 说太多请求）：会自动再试
-- 读取 Google 时看到这些就略过，不会把已经在 App 删掉的活动又读回来
CREATE TABLE IF NOT EXISTS google_pending_deletes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL,
  google_event_id TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, calendar_id, google_event_id)
);
ALTER TABLE public.google_pending_deletes ENABLE ROW LEVEL SECURITY;
