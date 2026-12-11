-- 每个日历自己管理：管理员、时区、备份、管理员申请都分日历
ALTER TABLE calendar_members ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE calendars ADD COLUMN IF NOT EXISTS timezone TEXT;
ALTER TABLE admin_requests ADD COLUMN IF NOT EXISTS calendar_id INT REFERENCES calendars(id) ON DELETE CASCADE;
ALTER TABLE saved_backups ADD COLUMN IF NOT EXISTS calendar_id INT;
DROP INDEX IF EXISTS admin_requests_pending_uq;
CREATE UNIQUE INDEX IF NOT EXISTS admin_requests_pending_cal_uq ON admin_requests (user_id, calendar_id) WHERE status = 'pending';
-- 旧的申请：算在他第一个日历
UPDATE admin_requests r SET calendar_id = (SELECT calendar_id FROM calendar_members m WHERE m.user_id = r.user_id ORDER BY calendar_id LIMIT 1) WHERE calendar_id IS NULL;
