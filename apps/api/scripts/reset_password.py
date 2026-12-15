"""Host-only recovery for a family installation without SMTP.

Run interactively inside the API container:
  docker compose exec api python scripts/reset_password.py USERNAME
"""
from __future__ import annotations

import argparse
import asyncio
import getpass
import sys

from sqlalchemy import update

from app.auth.password import hash_password
from app.db.session import SessionLocal, engine
from app.models.user import User
from app.services.login_throttle_service import reset_account


async def reset_user(username: str, password: str) -> bool:
    """Reset an active exact-match account and revoke its browser sessions."""
    password_hash = hash_password(password)
    async with SessionLocal() as session:
        found = await session.scalar(
            update(User)
            .where(User.username == username, User.is_active.is_(True))
            .values(
                password_hash=password_hash,
                token_version=User.token_version + 1,
                password_reset_digest=None,
                password_reset_expires_at=None,
            )
            .returning(User.id)
        )
        if found is None:
            await session.rollback()
            return False
        await session.commit()
        await reset_account(session, username=username)
        return True


async def _run(username: str, password: str) -> bool:
    try:
        return await reset_user(username, password)
    finally:
        await engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("username", help="Exact account username")
    args = parser.parse_args()
    if not sys.stdin.isatty():
        parser.error("Run in an interactive terminal; passwords are never accepted as arguments")
    password = getpass.getpass("New password (8–128 characters): ")
    if not 8 <= len(password) <= 128:
        parser.error("Password must be 8–128 characters")
    if password != getpass.getpass("Repeat new password: "):
        parser.error("Passwords do not match")
    found = asyncio.run(_run(args.username, password))
    if not found:
        print("Active account not found", file=sys.stderr)
        return 1
    print("Password reset; previous browser sessions revoked")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
