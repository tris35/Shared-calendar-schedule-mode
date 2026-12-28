-- 防止重复新增：网页每个修改都带一个编号（x-op-key），重送时编号一样。
-- 伺服器记住 24 小时内做过的编号和结果；同一个编号再来 → 不再做一次，直接回覆上次的结果
CREATE TABLE IF NOT EXISTS op_keys (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  status INTEGER,            -- 空的 = 正在处理
  body TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS op_keys_created ON op_keys (created_at);
ALTER TABLE op_keys ENABLE ROW LEVEL SECURITY;
