-- 每个帐号记住上次打开的日历（换手机、重新登录也打开同一个）
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_calendar_id INTEGER;
