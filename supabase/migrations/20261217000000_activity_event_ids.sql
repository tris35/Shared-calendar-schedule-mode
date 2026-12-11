-- 一次改很多活动（例如 Reports 的批量套用）：记住是哪几个，最新动态里可以展开看
ALTER TABLE activity ADD COLUMN IF NOT EXISTS event_ids INT[];
