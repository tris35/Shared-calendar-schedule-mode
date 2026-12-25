-- 共享日历的资料库（Cloudflare D1 / SQLite）
-- 时间一律存 ISO 文字（2026-12-25T10:00:00.000Z）；日期存 YYYY-MM-DD；
-- 清单（数字、文字、日期）和 JSON 都存 JSON 文字；是/否存 1/0。

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  lang TEXT NOT NULL DEFAULT 'en',
  wa_allowed INTEGER NOT NULL DEFAULT 0,
  emoji TEXT, color TEXT,
  birth_month INTEGER CHECK (birth_month IS NULL OR (birth_month BETWEEN 1 AND 12)),
  birth_day INTEGER CHECK (birth_day IS NULL OR (birth_day BETWEEN 1 AND 31)),
  timezone TEXT,
  onboarded INTEGER NOT NULL DEFAULT 0,
  removed_at TEXT,
  activity_seen INTEGER NOT NULL DEFAULT 0,
  avatar_v INTEGER,
  tours_seen TEXT NOT NULL DEFAULT '[]',
  link_owner INTEGER REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX users_link_owner_cal ON users (link_owner, email) WHERE link_owner IS NOT NULL;

CREATE TABLE calendars (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  label_names TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  event_templates TEXT, labels TEXT, color TEXT, timezone TEXT
);

CREATE TABLE calendar_members (
  calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  is_admin INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (calendar_id, user_id)
);
CREATE INDEX calendar_members_user_idx ON calendar_members (user_id);

CREATE TABLE calendar_invites (
  token TEXT PRIMARY KEY,
  calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT, email TEXT,
  used_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  used_at TEXT
);

CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#4f9d69',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  emoji TEXT,
  calendar_id INTEGER REFERENCES calendars(id) ON DELETE CASCADE
);
CREATE INDEX members_calendar_idx ON members (calendar_id);

CREATE TABLE event_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  calendar_id INTEGER REFERENCES calendars(id) ON DELETE CASCADE,
  freq TEXT NOT NULL CHECK (freq IN ('daily','weekly','monthly','yearly')),
  every INTEGER NOT NULL DEFAULT 1 CHECK (every BETWEEN 1 AND 99),
  weekdays TEXT,
  monthly_by TEXT CHECK (monthly_by IS NULL OR monthly_by IN ('date','nth')),
  monthdays TEXT, nth TEXT,
  first_date TEXT NOT NULL, until_date TEXT,
  exdates TEXT NOT NULL DEFAULT '[]',
  tpl TEXT NOT NULL,
  generated_to TEXT,
  created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  start TEXT NOT NULL,
  "end" TEXT,
  all_day INTEGER NOT NULL DEFAULT 0,
  notes TEXT, label TEXT,
  member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  remind INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  customer_phone TEXT, customer_note TEXT,
  customer_auto INTEGER NOT NULL DEFAULT 1,
  customer_sent_at TEXT, customer_error TEXT,
  done_at TEXT, done_by TEXT, customer_name TEXT,
  customer_hidden INTEGER NOT NULL DEFAULT 0,
  customer_send_at TEXT,
  stage TEXT NOT NULL DEFAULT 'booked',
  amount_total NUMERIC, amount_paid NUMERIC,
  calendar_id INTEGER REFERENCES calendars(id) ON DELETE CASCADE,
  customer_source TEXT, customer_lookup TEXT, customer_lookup_detail TEXT,
  source_color TEXT, template_id TEXT,
  brand TEXT CHECK (brand IS NULL OR brand IN ('Legends','WM')),
  soft TEXT CHECK (soft IS NULL OR soft IN ('non_all_soft','all_soft')),
  sales_type TEXT CHECK (sales_type IS NULL OR sales_type IN ('visit','vc')),
  label_id TEXT,
  created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  birthday_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  person_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  dash_excluded INTEGER NOT NULL DEFAULT 0,
  extra TEXT,
  series_id INTEGER REFERENCES event_series(id) ON DELETE SET NULL,
  series_date TEXT,
  location TEXT, url TEXT, reminders TEXT
);
CREATE UNIQUE INDEX events_birthday_uq ON events (calendar_id, birthday_user_id, substr(start, 1, 4)) WHERE birthday_user_id IS NOT NULL;
CREATE INDEX events_cal_start_idx ON events (calendar_id, start);
CREATE INDEX events_deleted_idx ON events (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX events_series_idx ON events (series_id, series_date) WHERE series_id IS NOT NULL;
CREATE INDEX events_start_idx ON events (start);

CREATE TABLE photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
  blob_key TEXT NOT NULL, mime TEXT NOT NULL,
  caption TEXT, author TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  size INTEGER
);
CREATE INDEX photos_event_idx ON photos (event_id);

CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
  photo_id INTEGER REFERENCES photos(id) ON DELETE CASCADE,
  author TEXT, body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX comments_event_idx ON comments (event_id);

CREATE TABLE event_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
  author TEXT, action TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX event_log_event_idx ON event_log (event_id);

CREATE TABLE event_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  blob_key TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  author TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX event_files_event_idx ON event_files (event_id);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, body TEXT NOT NULL, ref TEXT, read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX notifications_user_idx ON notifications (user_id, id DESC);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  calendar_id INTEGER REFERENCES calendars(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL, title TEXT, event_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  event_ids TEXT
);
CREATE INDEX activity_cal_idx ON activity (calendar_id, id DESC);

CREATE TABLE admin_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decided_at TEXT,
  calendar_id INTEGER REFERENCES calendars(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX admin_requests_pending_cal_uq ON admin_requests (user_id, calendar_id) WHERE status = 'pending';

CREATE TABLE dash_manual (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  person TEXT NOT NULL, email TEXT,
  brand TEXT NOT NULL CHECK (brand IN ('Legends','WM')),
  non_all_soft INTEGER NOT NULL DEFAULT 0 CHECK (non_all_soft >= 0),
  all_soft INTEGER NOT NULL DEFAULT 0 CHECK (all_soft >= 0),
  visit INTEGER NOT NULL DEFAULT 0 CHECK (visit >= 0),
  vc INTEGER NOT NULL DEFAULT 0 CHECK (vc >= 0)
);
CREATE INDEX dash_manual_cal_idx ON dash_manual (calendar_id, month);

CREATE TABLE dash_rates (
  calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  brand TEXT NOT NULL CHECK (brand IN ('Legends','WM')),
  cat TEXT NOT NULL CHECK (cat IN ('photo','sales')),
  from_date TEXT NOT NULL,
  list NUMERIC, custom NUMERIC, updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (calendar_id, brand, cat, from_date)
);

CREATE TABLE google_links (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  gmail TEXT NOT NULL, refresh_token TEXT NOT NULL, calendar_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sync_token TEXT, last_pull_at TEXT, calendar_name TEXT,
  watch_id TEXT, watch_resource TEXT, watch_expires TEXT, pull_lease TEXT,
  pull_again INTEGER NOT NULL DEFAULT 0,
  app_calendar_id INTEGER REFERENCES calendars(id) ON DELETE SET NULL
);

CREATE TABLE google_calendars (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL,
  name TEXT, sync_token TEXT, watch_id TEXT, watch_resource TEXT, watch_expires TEXT,
  enabled INTEGER NOT NULL DEFAULT 1, color TEXT,
  PRIMARY KEY (user_id, calendar_id)
);

CREATE TABLE event_google (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  google_event_id TEXT NOT NULL,
  synced_at TEXT, error TEXT, etag TEXT, calendar_id TEXT, seen_at TEXT,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX event_google_cal_idx ON event_google (user_id, calendar_id, google_event_id);

CREATE TABLE google_twins (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL, google_event_id TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  etag TEXT,
  PRIMARY KEY (user_id, calendar_id, google_event_id)
);

CREATE TABLE sync_audit (
  cal TEXT NOT NULL, gid TEXT NOT NULL,
  title TEXT, start TEXT, "end" TEXT, all_day INTEGER, app_event_id INTEGER, status TEXT,
  PRIMARY KEY (cal, gid)
);

CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT, ip TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX login_attempts_email_idx ON login_attempts (email, at);
CREATE INDEX login_attempts_ip_idx ON login_attempts (ip, at);

CREATE TABLE password_resets (
  email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE photo_backups (
  blob_key TEXT PRIMARY KEY,
  copied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  gone_at TEXT
);

CREATE TABLE saved_backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  stamp TEXT NOT NULL, csv TEXT NOT NULL, json TEXT NOT NULL, counts TEXT,
  calendar_id INTEGER
);

CREATE TABLE user_avatars (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data BLOB NOT NULL, mime TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
