-- 意见回馈：文字 + 截图（截图放在照片空间 feedback/…），同时寄信给管理信箱
CREATE TABLE IF NOT EXISTS feedback (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  calendar_id INTEGER,
  body TEXT NOT NULL DEFAULT '',
  page TEXT,
  device TEXT,
  shot_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedback_user_time ON feedback (user_id, created_at);
ALTER TABLE feedback ENABLE ROW LEVEL SECURITY;
