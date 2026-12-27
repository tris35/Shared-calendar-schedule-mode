-- 活动可以绑定时区（例如纽约 09:00）；空的 = 跟着日历的时区
ALTER TABLE events ADD COLUMN IF NOT EXISTS time_zone TEXT;
