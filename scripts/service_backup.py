#!/usr/bin/env python3
"""Cold, complete Docker Compose backup for one IMS installation.

Usage: python3 scripts/service_backup.py backup OUT_DIR [--project ims-v2]
       python3 scripts/service_backup.py verify BACKUP_DIR
       python3 scripts/service_backup.py restore BACKUP_DIR --project NEW_PROJECT --confirm RESTORE_EMPTY_STACK

The Compose `backup` service (scripts/backup.sh) writes the same format every day without
stopping the stack; `verify` and `restore` here accept those folders too.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DB_FILE = "database.dump"
MEDIA_FILE = "media.tar.gz"
MANIFEST_FILE = "manifest.json"
ENV_FILE = "settings.env"
# Everything that writes to the database or media. The scheduler runs jobs on its own clock,
# so it has to stop with the API for the DB/media pair to be consistent.
WRITERS = ("nginx", "web", "api", "scheduler")


def compose(project: str, *args: str) -> list[str]:
    return ["docker", "compose", "--project-name", project, "--project-directory", str(ROOT), *args]


def run(command: list[str], **kwargs) -> subprocess.CompletedProcess:
    return subprocess.run(command, check=True, **kwargs)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def media_command(project: str, *args: str) -> list[str]:
    return ["docker", "run", "--rm", "-i", "-v", f"{project}_media:/data", "nginx:1.27.5-alpine", *args]


def check_media_archive(path: Path) -> None:
    with tarfile.open(path, "r:gz") as archive:
        for member in archive:
            name = Path(member.name)
            if name.is_absolute() or ".." in name.parts or not (member.isfile() or member.isdir()):
                raise ValueError(f"Unsafe media archive entry: {member.name}")


def verify(folder: Path) -> dict:
    manifest = json.loads((folder / MANIFEST_FILE).read_text(encoding="utf-8"))
    if manifest.get("format") != "ims-service-backup-v1":
        raise ValueError("Unsupported backup format")
    if not all(name in manifest.get("sha256", {}) for name in (DB_FILE, MEDIA_FILE)):
        raise ValueError("Backup is missing database or media")
    for filename in manifest.get("sha256", {}):
        if filename not in (DB_FILE, MEDIA_FILE, ENV_FILE):
            raise ValueError("Unexpected backup file")
        actual = sha256(folder / filename)
        if actual != manifest.get("sha256", {}).get(filename):
            raise ValueError(f"Checksum mismatch: {filename}")
    check_media_archive(folder / MEDIA_FILE)
    return manifest


def record_status(project: str, *, completed: str | None = None, restored: bool = False) -> None:
    """Store only timestamps on the installation, never backup contents or paths."""
    name = "verified" if completed else "failed"
    stamp = json.dumps({
        "at": datetime.now(timezone.utc).isoformat(),
        "created_at": completed,
        "restored": restored,
    }).encode()
    # Write in the same volume, then atomically replace the previous status.
    cmd = (
        'set -eu; umask 022; mkdir -p /data/.ims-status; '
        'tmp=$(mktemp /data/.ims-status/receipt.XXXXXX); '
        'cat > "$tmp"; chmod 644 "$tmp"; mv "$tmp" "/data/.ims-status/$1.json"'
    )
    try:
        run(media_command(project, "sh", "-c", cmd, "status", name), input=stamp)
    except (OSError, subprocess.CalledProcessError):
        print("Warning: unable to update the service backup status.", file=sys.stderr)


def backup(project: str, output: Path) -> None:
    folder = output / datetime.now(timezone.utc).strftime("ims-%Y%m%dT%H%M%SZ")
    folder.mkdir(parents=True, exist_ok=False)
    # Stopping all writers provides one consistent DB/media pair. Restart even on failure.
    run(compose(project, "stop", *WRITERS))
    try:
        with (folder / DB_FILE).open("wb") as target:
            run(compose(project, "exec", "-T", "postgres", "sh", "-c",
                        'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc'), stdout=target)
        with (folder / MEDIA_FILE).open("wb") as target:
            run(media_command(project, "tar", "-czf", "-", "-C", "/data", "."), stdout=target)
        if (ROOT / ".env").exists():
            shutil.copyfile(ROOT / ".env", folder / ENV_FILE)
        filenames = [DB_FILE, MEDIA_FILE] + ([ENV_FILE] if (folder / ENV_FILE).exists() else [])
        manifest = {
            "format": "ims-service-backup-v1",
            "created_at": datetime.now(timezone.utc).isoformat(),
            "source_project": project,
            "sha256": {filename: sha256(folder / filename) for filename in filenames},
        }
        (folder / MANIFEST_FILE).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        verify(folder)
        record_status(project, completed=manifest["created_at"])
        print(folder)
    except Exception:
        record_status(project)
        raise
    finally:
        run(compose(project, "up", "-d", *reversed(WRITERS)))


def restore(project: str, folder: Path) -> None:
    manifest = verify(folder)
    run(compose(project, "up", "-d", "--wait", "postgres"))
    # The restore target must be empty; it never silently overwrites a family database.
    count = run(compose(project, "exec", "-T", "postgres", "sh", "-c",
                        "psql -U \"$POSTGRES_USER\" -d \"$POSTGRES_DB\" -Atc \"SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'\""),
                capture_output=True, text=True)
    if int(count.stdout.strip()) != 0:
        raise ValueError("Restore target has tables; use a new, empty Compose project")
    run(compose(project, "stop", *WRITERS))
    with (folder / DB_FILE).open("rb") as source:
        run(compose(project, "exec", "-T", "postgres", "sh", "-c",
                    'exec pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges'),
            stdin=source)
    run(["docker", "volume", "create", "--label", f"com.docker.compose.project={project}",
         "--label", "com.docker.compose.volume=media", f"{project}_media"], stdout=subprocess.DEVNULL)
    with (folder / MEDIA_FILE).open("rb") as source:
        run(media_command(project, "tar", "-xzf", "-", "-C", "/data"), stdin=source)
    record_status(project, completed=manifest["created_at"], restored=True)
    run(compose(project, "up", "-d", "api", "web"))
    print(f"Restored into {project}; API and Web started. Start nginx separately when port 80 is free.")
    print("The scheduler and backup services were not started, so a drill sends no reminders.")


def main() -> None:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("backup", "verify", "restore"))
    parser.add_argument("path", type=Path)
    parser.add_argument("--project", default="ims-v2")
    parser.add_argument("--confirm")
    args = parser.parse_args()
    if args.action == "backup":
        backup(args.project, args.path)
    elif args.action == "verify":
        verify(args.path)
        print("Backup verified")
    else:
        if args.confirm != "RESTORE_EMPTY_STACK":
            parser.error("restore requires --confirm RESTORE_EMPTY_STACK")
        restore(args.project, args.path)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"Backup operation failed: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
