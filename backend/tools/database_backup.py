"""Consistent SQLite backup/restore to a new file, including stored original materials."""

import argparse
from pathlib import Path
import sqlite3


def copy_database(source, destination):
    source, destination = Path(source).resolve(), Path(destination).resolve()
    if not source.is_file():
        raise ValueError("源数据库不存在")
    if source == destination or destination.exists():
        raise ValueError("目标必须是尚不存在的新文件，不覆盖任何数据库")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as original:
        if original.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("源数据库完整性检查未通过")
        with destination.open("xb"):
            pass
        with sqlite3.connect(destination) as backup:
            original.backup(backup)
            if backup.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("目标数据库完整性检查未通过；保留文件供排查")
    return destination


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True)
    parser.add_argument("--destination", required=True)
    args = parser.parse_args()
    try:
        print("数据库复制并核验完成: " + str(copy_database(args.source, args.destination)))
    except (ValueError, sqlite3.Error, OSError) as exc:
        parser.exit(1, str(exc) + "\n")


if __name__ == "__main__":
    main()
