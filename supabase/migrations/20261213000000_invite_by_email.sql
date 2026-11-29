-- 邀请连结只给一个 Gmail 用；用过就不能再用。以前「谁都可以用」的连结全部作废
ALTER TABLE calendar_invites ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE calendar_invites ADD COLUMN IF NOT EXISTS used_by integer REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE calendar_invites ADD COLUMN IF NOT EXISTS used_at timestamptz;
UPDATE calendar_invites SET revoked = TRUE WHERE email IS NULL;
