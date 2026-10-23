"""Safe aggregate timings only: never log code, tokens, testcase IDs or hidden test contents."""

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import logging
import time

logger = logging.getLogger("cpatheval.oj_timing")


def elapsed_ms(start):
    return round((time.perf_counter() - start) * 1000, 3)


def emit(event, submission_id=None, **fields):
    logger.info(
        json.dumps(
            {
                "event": event,
                "submission_id": submission_id,
                "recorded_at": datetime.now(timezone.utc).isoformat(),
                **fields,
            },
            ensure_ascii=True,
        )
    )


@contextmanager
def measure(timings, stage):
    start = time.perf_counter()
    try:
        yield
    finally:
        timings[stage] = round(timings.get(stage, 0) + elapsed_ms(start), 3)
