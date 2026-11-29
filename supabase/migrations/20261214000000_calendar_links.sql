-- 每个日历可以连自己的 Gmail：同一个人有好几个日历要同步时，第 2 个以后的连接放在一个「同步帐号」下
-- （隐藏的 users 列，不能登录、不在任何日历里；link_owner = 真正的主人）
ALTER TABLE users ADD COLUMN IF NOT EXISTS link_owner INTEGER REFERENCES users(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS users_link_owner_cal ON users (link_owner, email) WHERE link_owner IS NOT NULL;
-- 每个日历自己的颜色（顶部切换日历时的小圆点）
ALTER TABLE calendars ADD COLUMN IF NOT EXISTS color TEXT;
