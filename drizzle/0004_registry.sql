CREATE TABLE registry_entries(
 id TEXT PRIMARY KEY, catalog_key TEXT UNIQUE,
 kind TEXT NOT NULL CHECK(kind IN ('mcp','plugin','skill')),
 name TEXT NOT NULL, url TEXT, note TEXT NOT NULL DEFAULT '',
 origin TEXT NOT NULL CHECK(origin IN ('manual','catalog')),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX registry_entry_link ON registry_entries(kind,url) WHERE url IS NOT NULL;
--> statement-breakpoint
CREATE TABLE registry_policy(
 entry_id TEXT NOT NULL REFERENCES registry_entries(id),
 role_id TEXT NOT NULL, policy TEXT NOT NULL CHECK(policy IN ('allow','deny','unassigned')),
 updated_at TEXT NOT NULL, PRIMARY KEY(entry_id,role_id)
);
--> statement-breakpoint
CREATE TABLE registry_observations(
 entry_id TEXT NOT NULL REFERENCES registry_entries(id),
 scope TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('listed','verified','unavailable')),
 source TEXT NOT NULL, observed_at TEXT NOT NULL, last_verified_at TEXT,
 PRIMARY KEY(entry_id,scope)
);
--> statement-breakpoint
CREATE TABLE registry_events(id TEXT PRIMARY KEY,entry_id TEXT NOT NULL REFERENCES registry_entries(id),
 action TEXT NOT NULL, scope TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX registry_events_time ON registry_events(created_at);
