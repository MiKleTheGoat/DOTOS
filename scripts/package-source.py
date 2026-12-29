#!/usr/bin/env python3
"""Build a portable, source-only ZIP from an explicit manifest (no checkout traversal)."""
import argparse
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
TOP = "DOTOS/"
# Each addition needs a review; do not replace these names with git ls-files or rglob.
FILES = """
.gitignore .dockerignore Dockerfile compose.yaml compose.mcp.yaml compose.team.yaml install.sh install.ps1 package.json package-lock.json
art/cloud.glb art/cloud.webp art/mac.glb art/mac.webp art/world.js art/render_islands.py
worker/ui.html worker/backend.js worker/registry.js worker/inventory-selection.js
drizzle/0000_records.sql drizzle/0001_team_protocol.sql drizzle/0002_team_archive.sql
drizzle/0003_team_board.sql drizzle/0004_registry.sql drizzle/0005_registry_discovery.sql drizzle/0006_team_members.sql
local/server.mjs local/db.mjs local/mcp.mjs local/mcp-key.mjs local/test-mcp-team.mjs cli/dotos cli/dotos.cmd cli/dotos.ps1 cli/test-posix.sh cli/inventory.py cli/test-inventory.py
scripts/build.mjs scripts/dev.mjs scripts/validate-artifact.mjs scripts/package-source.py
scripts/test-fixture.mjs scripts/test.mjs scripts/test-hq.mjs scripts/test-kanban.mjs
scripts/test-kanban-entry.mjs scripts/test-registry.mjs scripts/test-registry-import.mjs scripts/test-inventory-ui.mjs scripts/test-roster.mjs scripts/test-release.py
AGENTS.md docs/ONBOARDING.md docs/PORTABLE-README.md docs/inventory.md docs/local-run.md docs/local-mcp.md docs/mcp.md docs/architecture.md
docs/workflow.md docs/security-and-limits.md docs/DESIGN.md docs/AUDIT.md docs/RELEASE-QA.md
docs/roles/root-dot.md docs/roles/lead.md docs/roles/research.md docs/roles/developer.md
docs/roles/analyst.md docs/roles/designer.md docs/roles/reviewer.md
""".split()
INCLUDE = re.compile(r'<!--\s*include:\s*([^\s]+)\s*-->')
PART = re.compile(r'ui/(?:styles/[A-Za-z0-9_-]+\.css|fragments/[A-Za-z0-9_-]+\.js)\Z')
# Defense in depth, not proof that arbitrary files are safe to distribute.
SENSITIVE = re.compile(rb'(?i)(-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'
                       rb'|(?:appgprj_|ccarenv_b64_|libfile_)[a-z0-9_-]{10,}'
                       rb'|https?://[a-z0-9.-]+\.chatgpt\.site\b'
                       rb'|\b[0-9a-f]{64}~[0-9a-f]{32}\b'
                       rb'|/workspace/scratch/[a-f0-9]{8,}'
                       rb'|(?:ghp_|sk-proj-|xox[bp]-)[a-z0-9_-]{16,})')
EXEC = {'install.sh', 'cli/dotos', 'cli/test-posix.sh', 'scripts/package-source.py', 'scripts/test-release.py'}


def source(root, name):
    path = root.joinpath(*PurePosixPath(name).parts)
    if path.resolve() != path or not path.is_file():
        raise ValueError("Missing or linked manifest entry: " + name)
    data = path.read_bytes()
    if SENSITIVE.search(data):
        raise ValueError("Unexpected credential or private project marker in: " + name)
    return data


def entries(root):
    root = Path(root).resolve()
    files = {name: source(root, name) for name in FILES}
    # Select only the build inputs explicitly included by the UI template;
    # an unreferenced private note beside a CSS/JS fragment cannot get into the ZIP.
    for part in INCLUDE.findall(files['worker/ui.html'].decode('utf-8')):
        if not PART.fullmatch(part):
            raise ValueError("Unsupported UI include")
        name = 'worker/' + part
        files[name] = source(root, name)
    files['README.md'] = files['docs/PORTABLE-README.md']  # Not the hosted project's README.
    return files


def pack(root, out, replace=False):
    out = Path(out).absolute()
    root = Path(root).resolve()
    if out.suffix.lower() != ".zip" or out.is_symlink():
        raise ValueError("Use an ordinary .zip output path")
    if out.exists() and not replace:
        raise FileExistsError("Output already exists; use a new name or --replace")
    files = entries(root)
    # Validate all inputs before creating the candidate; publish complete bytes only.
    handle = tempfile.NamedTemporaryFile(dir=out.parent, prefix='.dotos-release-', suffix='.tmp', delete=False)
    temp = Path(handle.name)
    try:
        with handle, ZipFile(handle, 'w', compression=ZIP_DEFLATED) as z:
            for name, data in sorted(files.items()):
                info = ZipInfo(TOP + name, (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.compress_type = ZIP_DEFLATED
                info.external_attr = (0o100000 | (0o755 if name in EXEC else 0o644)) << 16
                z.writestr(info, data)
        if replace:
            os.replace(temp, out)
        else:
            # Atomic no-clobber on the same volume; supported by NTFS and POSIX.
            os.link(temp, out)
        return len(files), hashlib.sha256(out.read_bytes()).hexdigest()
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', '-o', type=Path, required=True, help='Destination .zip path (parent directory must exist)')
    parser.add_argument('--replace', action='store_true', help='Replace the chosen output if it already exists')
    args = parser.parse_args()
    try:
        count, digest = pack(ROOT,args.output,args.replace)
    except (OSError, ValueError) as e:
        parser.exit(1, f"Package not created: {e}\n")
    print(f"{count} files | SHA-256 {digest} | {args.output}")


if __name__ == '__main__':
    main()

