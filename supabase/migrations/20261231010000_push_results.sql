-- 每个提醒送到每台手机的结果（推送服务回的状态码，例如 "201,410"；没有开通知的手机 → "no_device"）
ALTER TABLE push_sent ADD COLUMN IF NOT EXISTS results TEXT;
