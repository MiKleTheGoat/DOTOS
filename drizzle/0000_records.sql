CREATE TABLE IF NOT EXISTS records (
 id TEXT PRIMARY KEY NOT NULL,
 kind TEXT NOT NULL,
 title TEXT NOT NULL,
 status TEXT NOT NULL,
 source TEXT NOT NULL,
 payload TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS records_kind_updated ON records(kind, updated_at);
