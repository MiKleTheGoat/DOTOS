CREATE TABLE IF NOT EXISTS team_members (
 id TEXT PRIMARY KEY NOT NULL,
 role TEXT NOT NULL CHECK (role IN ('lead','research','developer','analyst','designer','reviewer')),
 slot TEXT NOT NULL CHECK (slot IN ('A','B','C','D','E','F')),
 active INTEGER NOT NULL CHECK (active IN (0,1)),
 activated_at TEXT,
 retired_at TEXT,
 UNIQUE(role,slot)
);
--> statement-breakpoint
INSERT OR IGNORE INTO team_members(id,role,slot,active,activated_at)
WITH roles(role) AS (VALUES ('lead'),('research'),('developer'),('analyst'),('designer'),('reviewer')),
 slots(slot) AS (VALUES ('A'),('B'),('C'),('D'),('E'),('F'))
SELECT CASE WHEN slot='A' THEN role ELSE role||'-'||slot END, role, slot,
 CASE WHEN slot='A' THEN 1 ELSE 0 END,
 CASE WHEN slot='A' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END
FROM roles CROSS JOIN slots;
