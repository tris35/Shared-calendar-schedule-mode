-- 删除旧的备份表（archive schema），并取消已不需要的排程（线上已执行：20261226041802）
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'archive' loop
    execute format('drop table if exists archive.%I', t.tablename);
  end loop;
  if exists (select 1 from pg_namespace where nspname = 'cron') and exists (select 1 from cron.job where jobname = 'drop-trash-backup-20261128') then
    perform cron.unschedule('drop-trash-backup-20261128');
  end if;
end $$;
