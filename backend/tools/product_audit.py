"""Read-only, aggregate SQLite product inventory; never exports accounts or answers."""

import argparse
import json
from pathlib import Path
import sqlite3


def inventory(path):
    database = Path(path).resolve(strict=True)
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as connection:
        connection.execute("PRAGMA query_only=ON")
        tables = [row[0] for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        counts = {}
        for table in tables:
            quoted = '"' + table.replace('"', '""') + '"'
            counts[table] = connection.execute(f"SELECT COUNT(*) FROM {quoted}").fetchone()[0]
        versions = [row[0] for row in connection.execute("SELECT version_num FROM alembic_version")] \
            if "alembic_version" in tables else []
    return dict(read_only=True, schema_versions=versions, table_counts=counts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", help="Existing SQLite database; opened read-only")
    parser.add_argument("--output", help="Optional aggregate JSON report (no account/answer fields)")
    args = parser.parse_args()
    data = json.dumps(inventory(args.database), ensure_ascii=False, indent=2) + "\n"
    if args.output:
        target = Path(args.output)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(data, encoding="utf-8")
    print(data)


if __name__ == "__main__":
    main()
