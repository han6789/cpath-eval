"""Harden an unused official release configuration. Does not start services or print secrets."""

import os
import secrets
from pathlib import Path

path = Path("judge0.conf")
original = path.read_text()
if any(
    line.startswith("AUTHN_TOKEN=") and line.split("=", 1)[1]
    for line in original.splitlines()
):
    raise SystemExit(
        "Existing authentication found; refusing to overwrite credentials."
    )
values = {
    "REDIS_PASSWORD": secrets.token_hex(32),
    "POSTGRES_PASSWORD": secrets.token_hex(32),
    "AUTHN_TOKEN": secrets.token_hex(32),
    "AUTHN_HEADER": "X-Auth-Token",
    "SECRET_KEY_BASE": secrets.token_hex(64),
    "JUDGE0_TELEMETRY_ENABLE": "false",
    "COUNT": "1",
    "INTERVAL": "0.1",
    "RAILS_SERVER_PROCESSES": "1",
    "RAILS_MAX_THREADS": "2",
    "MAX_QUEUE_SIZE": "30",
    "ENABLE_WAIT_RESULT": "false",
    "ENABLE_CALLBACKS": "false",
    "ENABLE_ADDITIONAL_FILES": "false",
    "ENABLE_SUBMISSION_DELETE": "false",
    "ENABLE_COMPILER_OPTIONS": "false",
    "ENABLE_COMMAND_LINE_ARGUMENTS": "false",
    "ALLOW_ENABLE_NETWORK": "false",
    "ENABLE_NETWORK": "false",
    "CPU_TIME_LIMIT": "2",
    "MAX_CPU_TIME_LIMIT": "10",
    "WALL_TIME_LIMIT": "5",
    "MAX_WALL_TIME_LIMIT": "15",
    "MEMORY_LIMIT": "128000",
    "MAX_MEMORY_LIMIT": "256000",
    "MAX_PROCESSES_AND_OR_THREADS": "20",
    "MAX_MAX_PROCESSES_AND_OR_THREADS": "40",
    "MAX_NUMBER_OF_RUNS": "1",
    "MAX_FILE_SIZE": "1024",
    "MAX_MAX_FILE_SIZE": "1024",
    "ALLOW_ENABLE_PER_PROCESS_AND_THREAD_TIME_LIMIT": "false",
    "ALLOW_ENABLE_PER_PROCESS_AND_THREAD_MEMORY_LIMIT": "false",
}
rows = original.splitlines()
for key, value in values.items():
    matches = [i for i, row in enumerate(rows) if row.startswith(key + "=")]
    if len(matches) != 1:
        raise SystemExit("Unsupported official configuration field: " + key)
    rows[matches[0]] = key + "=" + value
os.chmod(path, 0o600)
os.chown(
    path, 1000, 1000
)  # Official image runs as UID 1000; parent directory stays root-only.
path.write_text("\n".join(rows) + "\n")
print("Configured authentication, limits and network isolation; secrets not displayed.")
