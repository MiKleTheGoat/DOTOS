ALTER TABLE team_queue ADD COLUMN parent_task_id TEXT REFERENCES team_queue(id);
--> statement-breakpoint
ALTER TABLE team_events ADD COLUMN report_id TEXT REFERENCES team_reports(id);
--> statement-breakpoint
CREATE TABLE team_task_artifact_versions (
 event_id TEXT PRIMARY KEY NOT NULL REFERENCES team_events(id),
 name TEXT NOT NULL,
 content TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX team_queue_parent ON team_queue(parent_task_id);
--> statement-breakpoint
CREATE INDEX team_reports_task_time ON team_reports(task_id,created_at);
--> statement-breakpoint
CREATE INDEX team_events_task_time ON team_events(task_id,created_at);
