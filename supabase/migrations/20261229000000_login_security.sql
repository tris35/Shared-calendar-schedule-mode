-- 忘记密码的次数限制：每次寄验证码 / 试验证码都记一笔（只留一天）
CREATE TABLE IF NOT EXISTS reset_attempts (
  id    BIGSERIAL PRIMARY KEY,
  kind  TEXT NOT NULL CHECK (kind IN ('send', 'try')),
  email TEXT NOT NULL,
  ip    TEXT NOT NULL DEFAULT '',
  at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reset_attempts_email_idx ON reset_attempts (kind, email, at);
CREATE INDEX IF NOT EXISTS reset_attempts_ip_idx ON reset_attempts (kind, ip, at);
ALTER TABLE public.reset_attempts ENABLE ROW LEVEL SECURITY;

-- 登出的登录钥匙（只存 hash）：登出后那把钥匙不能再用。登录不会过期，所以这张表不能清
CREATE TABLE IF NOT EXISTS revoked_tokens (
  token_hash TEXT PRIMARY KEY,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.revoked_tokens ENABLE ROW LEVEL SECURITY;

-- 网页用的公开身份完全不能碰这两张表（本机测试没有这两个身份）
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.reset_attempts, public.revoked_tokens FROM anon, authenticated;
    REVOKE ALL ON SEQUENCE public.reset_attempts_id_seq FROM anon, authenticated;
  END IF;
END $$;
