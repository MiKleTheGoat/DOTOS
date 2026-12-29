CREATE TABLE IF NOT EXISTS team_queue (
 id TEXT PRIMARY KEY NOT NULL,
 title TEXT NOT NULL,
 description TEXT NOT NULL,
 role_hint TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL CHECK (status IN ('queued','claimed','done','failed','cancelled')),
 claimant TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS team_reports (
 id TEXT PRIMARY KEY NOT NULL,
 task_id TEXT NOT NULL REFERENCES team_queue(id),
 sender_role TEXT NOT NULL,
 recipient_role TEXT NOT NULL,
 body TEXT NOT NULL,
 created_at TEXT NOT NULL,
 read_at TEXT
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS team_workspace (
 role_id TEXT NOT NULL,
 name TEXT NOT NULL,
 content TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY (role_id,name)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS team_events (
 id TEXT PRIMARY KEY NOT NULL,
 task_id TEXT,
 actor TEXT NOT NULL,
 action TEXT NOT NULL,
 description TEXT NOT NULL,
 created_at TEXT NOT NULL
);
