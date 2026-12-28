-- 拿掉以前搬资料留下的临时副本（tmp_merge，App 没有用到；线上已执行：20261228141409）
DROP SCHEMA IF EXISTS tmp_merge CASCADE;
