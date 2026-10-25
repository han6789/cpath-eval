"""Timestamp identities: SQLite drops the UTC offset on datetime round trips."""

from datetime import datetime, timezone


def timestamp_key(value: datetime) -> str:
    # Application timestamps are UTC. Preserve legacy SQLite's suffix-free key
    # while treating aware values (including nonzero offsets) as the same instant.
    aware = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
    return aware.astimezone(timezone.utc).replace(tzinfo=None).isoformat()


def timestamp_matches(revision: str, value: datetime) -> bool:
    try:
        return timestamp_key(datetime.fromisoformat(revision)) == timestamp_key(value)
    except (ValueError, TypeError, OverflowError):
        return False
