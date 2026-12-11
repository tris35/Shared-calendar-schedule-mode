-- 模板自己加的栏位：每个活动填的内容（{栏位 id: 值}）
ALTER TABLE events ADD COLUMN IF NOT EXISTS extra JSONB;
