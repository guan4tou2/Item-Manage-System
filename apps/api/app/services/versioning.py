"""以 `updated_at` 作為版本的樂觀鎖（`If-Match` 標頭）。

用戶端把讀到的 `updated_at` 原樣放進 `If-Match`；伺服器上的版本已經不同就回 412，
什麼都不寫入。沒帶標頭的用戶端行為不變（後寫入者覆蓋）。
"""
from __future__ import annotations

from datetime import UTC, datetime

from fastapi import HTTPException


def as_utc(value: datetime) -> datetime:
    # SQLite 不保留時區；資料庫中的 naive 時間一律視為 UTC。
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def parse_if_match(if_match: str | None) -> datetime | None:
    """接受裸時間戳、加引號或 `W/` 弱驗證前綴；格式錯誤回 422。"""
    if if_match is None:
        return None
    value = if_match.strip()
    if value.startswith("W/"):
        value = value[2:]
    if value.startswith('"') and value.endswith('"'):
        value = value[1:-1]
    try:
        return as_utc(datetime.fromisoformat(value))
    except ValueError:
        raise HTTPException(status_code=422, detail="invalid If-Match timestamp") from None


def is_stale(if_match: str | None, updated_at: datetime) -> bool:
    expected = parse_if_match(if_match)
    return expected is not None and expected != as_utc(updated_at)


def ensure_current(if_match: str | None, updated_at: datetime, *, code: str) -> None:
    if is_stale(if_match, updated_at):
        raise HTTPException(status_code=412, detail={"code": code})
