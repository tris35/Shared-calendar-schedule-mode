-- 自己的服务器用：补上 Supabase 才有的东西，让 supabase/migrations 里的 SQL 可以照常执行
-- 排程（pg_cron）在这里不用：改由后端程式自己定时（selfhost/server.ts），所以 cron 只是空壳
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA IF NOT EXISTS cron;
CREATE TABLE IF NOT EXISTS cron.job (jobid BIGSERIAL PRIMARY KEY, jobname TEXT UNIQUE, schedule TEXT, command TEXT);
CREATE OR REPLACE FUNCTION cron.schedule(name TEXT, sched TEXT, cmd TEXT) RETURNS BIGINT LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (name, sched, cmd)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command RETURNING jobid $$;
CREATE OR REPLACE FUNCTION cron.unschedule(name TEXT) RETURNS BOOLEAN LANGUAGE sql AS $$
  WITH d AS (DELETE FROM cron.job WHERE jobname = name RETURNING 1) SELECT EXISTS (SELECT 1 FROM d) $$;
CREATE OR REPLACE FUNCTION cron.alter_job(job_id BIGINT, schedule TEXT DEFAULT NULL, command TEXT DEFAULT NULL) RETURNS VOID LANGUAGE sql AS $$
  UPDATE cron.job SET schedule = COALESCE(alter_job.schedule, cron.job.schedule), command = COALESCE(alter_job.command, cron.job.command) WHERE jobid = job_id $$;

-- 记录哪些 supabase/migrations 已经执行过（update.sh 用）
CREATE TABLE IF NOT EXISTS public.selfhost_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());
