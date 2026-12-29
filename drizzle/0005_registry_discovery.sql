-- An owner-selected inventory entry is not a trusted platform observation.
CREATE TABLE registry_discoveries (
 entry_id TEXT PRIMARY KEY NOT NULL REFERENCES registry_entries(id),
 item_key TEXT NOT NULL UNIQUE,
 source TEXT NOT NULL CHECK(source IN ('skills_dir','plugin_cache','mcp_bundle','mcp_config')),
 detected_at TEXT NOT NULL,
 imported_at TEXT NOT NULL
);
