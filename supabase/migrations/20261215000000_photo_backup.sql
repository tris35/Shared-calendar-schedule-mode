-- 照片备份：每张照片复制一份到私人 bucket「photo-backup」（同一个 Supabase）
-- 照片在 App 里删掉后，备份再留 30 天（gone_at 开始算）才清掉
CREATE TABLE IF NOT EXISTS photo_backups (
  blob_key TEXT PRIMARY KEY,
  copied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  gone_at TIMESTAMPTZ
);
ALTER TABLE public.photo_backups ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.photo_backups FROM anon, authenticated;
  END IF;
END $$;
