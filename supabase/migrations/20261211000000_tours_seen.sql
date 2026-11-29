-- 导览（Photo Selection / Sales Analysis / Rates 页的步骤说明）：只有新注册的人会自动弹出一次
-- 已经有的帐号：当作都看过了；新帐号：空的
ALTER TABLE users ADD COLUMN IF NOT EXISTS tours_seen text[] NOT NULL DEFAULT '{photo,sales,rates}';
ALTER TABLE users ALTER COLUMN tours_seen SET DEFAULT '{}';
