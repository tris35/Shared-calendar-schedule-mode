-- 手机收到通知后回报（看通知有没有被手机省电扣住）
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS last_ack_at TIMESTAMPTZ;
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS last_delay_sec INTEGER;
