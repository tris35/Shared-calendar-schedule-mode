-- 已执行 2026-12-14
-- 整理：App 用不到的旧表格搬进「archive」资料夹（schema），不删除资料
-- 11/28–11/29 修 Google 同步时留下的临时备份 + 旧「清单」功能（空表格）
-- 要搬回来：ALTER TABLE archive.<表格> SET SCHEMA public;
CREATE SCHEMA IF NOT EXISTS archive;
REVOKE ALL ON SCHEMA archive FROM anon, authenticated;

ALTER TABLE IF EXISTS public.backup_trash_20261128            SET SCHEMA archive;
ALTER TABLE IF EXISTS public.backup_trash_google_20261128     SET SCHEMA archive;
ALTER TABLE IF EXISTS public.backup_copies_20261129           SET SCHEMA archive;
ALTER TABLE IF EXISTS public.backup_copies_google_20261129    SET SCHEMA archive;
ALTER TABLE IF EXISTS public.backup_google_cals_user2_20261129 SET SCHEMA archive;
ALTER TABLE IF EXISTS public.backup_google_link_user2_20261129 SET SCHEMA archive;
ALTER TABLE IF EXISTS public.cleanup_google_20261129          SET SCHEMA archive;
ALTER TABLE IF EXISTS public.cleanup_google_dups              SET SCHEMA archive;
ALTER TABLE IF EXISTS public.event_checklist                  SET SCHEMA archive;
ALTER TABLE IF EXISTS public.checklist_templates              SET SCHEMA archive;

-- 12/27 自动删除旧回收站备份的排程：改成去 archive 找
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'drop-trash-backup-20261128') THEN
    PERFORM cron.alter_job(
      (SELECT jobid FROM cron.job WHERE jobname = 'drop-trash-backup-20261128'),
      command := 'drop table if exists archive.backup_trash_20261128; drop table if exists archive.backup_trash_google_20261128; select cron.unschedule(''drop-trash-backup-20261128'');'
    );
  END IF;
END $$;
