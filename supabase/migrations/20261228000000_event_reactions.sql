-- 留言 / 照片 / 文件的表情回应（长按选表情，双击 = ❤️）
CREATE TABLE IF NOT EXISTS event_reactions (
  id          SERIAL PRIMARY KEY,
  event_id    INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('comment', 'photo', 'file')),
  target_id   INTEGER NOT NULL,
  user_id     INTEGER NOT NULL,
  author      TEXT,
  emoji       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (target_type, target_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS event_reactions_event ON event_reactions (event_id);
ALTER TABLE event_reactions ENABLE ROW LEVEL SECURITY;
