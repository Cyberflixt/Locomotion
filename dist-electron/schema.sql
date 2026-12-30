PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS columns (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('text', 'number', 'enum', 'checkbox', 'progress', 'date')),
  position   INTEGER NOT NULL,
  width      INTEGER DEFAULT 180,
  config     TEXT
);

CREATE TABLE IF NOT EXISTS enum_options (
  id         TEXT PRIMARY KEY,
  column_id  TEXT NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
  label      TEXT NOT NULL,
  color      TEXT NOT NULL,
  position   INTEGER NOT NULL,
  UNIQUE(column_id, label)
);

CREATE TABLE IF NOT EXISTS rows (
  id         TEXT PRIMARY KEY,
  parent_id  TEXT REFERENCES rows(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  is_open    INTEGER NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cells (
  row_id     TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,
  column_id  TEXT NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
  value      TEXT,
  PRIMARY KEY (row_id, column_id)
);

CREATE INDEX IF NOT EXISTS idx_rows_parent ON rows(parent_id, position);
CREATE INDEX IF NOT EXISTS idx_enum_col ON enum_options(column_id, position);
