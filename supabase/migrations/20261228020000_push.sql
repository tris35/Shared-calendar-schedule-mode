-- 手机通知：每台手机的推送订阅 + 已经送过的提醒（不重复送）
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions (user_id);
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS push_sent (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  minutes  INTEGER NOT NULL,
  start    TIMESTAMPTZ NOT NULL,
  sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, minutes, start)
);
ALTER TABLE push_sent ENABLE ROW LEVEL SECURITY;
