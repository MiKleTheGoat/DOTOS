ALTER TABLE team_queue ADD COLUMN archived_at TEXT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS team_queue_archive ON team_queue(archived_at, status, created_at);
