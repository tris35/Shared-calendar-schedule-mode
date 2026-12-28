-- PR3：同时操作时的保护
-- 1) 一个日历只能有一个创建者（资料库保证）。已经有重复的 → 先不建，记录提醒（要人手检查后再建）
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM calendar_members WHERE role = 'owner' GROUP BY calendar_id HAVING count(*) > 1) THEN
    RAISE NOTICE 'calendar_members_one_owner NOT created: some calendars have more than one owner row';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS calendar_members_one_owner ON calendar_members (calendar_id) WHERE role = 'owner';
  END IF;
END $$;
-- 2) 一个 Gmail 只能由一个连结使用（不分大小写；google_links.user_id 是主键，所以一个帐号本来就只有一个）
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM google_links GROUP BY lower(gmail) HAVING count(*) > 1) THEN
    RAISE NOTICE 'google_links_gmail_lc NOT created: duplicate Gmail rows';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS google_links_gmail_lc ON google_links (lower(gmail));
  END IF;
END $$;

-- 3) 每个连结帐号的 Google 授权「版本」：每次开始连接 / 中断 → +1。旧版本的回调不能再存连结
CREATE TABLE IF NOT EXISTS google_oauth_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  gen BIGINT NOT NULL DEFAULT 0
);
-- 每一次「连接 Google 日历」= 一笔；回调只用自己这一笔
CREATE TABLE IF NOT EXISTS google_oauth_attempts (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gen BIGINT NOT NULL,
  gmail_lc TEXT NOT NULL,
  calendar_id INTEGER,                    -- 要同步的 App 日历（中断时用）
  status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'committed', 'failed', 'expired', 'late_result_queued')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS google_oauth_attempts_open ON google_oauth_attempts (user_id) WHERE status = 'started';
CREATE INDEX IF NOT EXISTS google_oauth_attempts_gmail_open ON google_oauth_attempts (gmail_lc, created_at) WHERE status = 'started';

-- 4) 要撤销的 Google 授权：每个 token 一笔（不分组），先存好再慢慢撤销；做完才标 done，不会先删掉
CREATE TABLE IF NOT EXISTS google_revoke_outbox (
  id BIGSERIAL PRIMARY KEY,
  token_fp TEXT NOT NULL UNIQUE,          -- token 的指纹（HMAC），同一个 token 只排一次
  token_enc TEXT,                         -- 加密的 token；做完后清空
  gmail_lc TEXT NOT NULL,
  source TEXT NOT NULL,                   -- disconnect / late_result / wrong_account / taken / save_failed
  attempt_id BIGINT REFERENCES google_oauth_attempts(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done')),
  attempts INT NOT NULL DEFAULT 0,
  next_try_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_owner TEXT,
  lease_until TIMESTAMPTZ,
  result TEXT,                            -- ok / invalid_token / in_use / gave_up
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS google_revoke_outbox_due ON google_revoke_outbox (next_try_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS google_revoke_outbox_lease ON google_revoke_outbox (lease_until) WHERE status = 'processing';

ALTER TABLE google_oauth_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_oauth_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_revoke_outbox ENABLE ROW LEVEL SECURITY;
