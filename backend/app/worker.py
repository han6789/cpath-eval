import logging
import time
from threading import Event, Thread
from app.adapters.judge0 import Judge0
from app.config import get_settings
from app.db import SessionLocal
from app.services.judging import process_one
from app.services.route_adjustments import process_next
from app.services.book_analysis import process_next as process_book
from app.services.course_plans import process_next as process_plan
from app.services.course_bodies import process_next as process_body


def adjustment_loop(factory, stop):
    """One model lane, independent of the Judge0 lane, with a durable SQL queue."""
    while not stop.is_set():
        try:
            if not process_next(factory):
                stop.wait(1)
        except Exception as exc:
            logging.getLogger(__name__).error("Adjustment queue error (%s)", type(exc).__name__)
            stop.wait(3)


def book_loop(factory, stop):
    """Independent SQL model lane; one bounded batch and durable checkpoint per tick."""
    while not stop.is_set():
        try:
            if not process_body(factory) and not process_plan(factory) and not process_book(factory):
                stop.wait(1)
        except Exception as exc:
            logging.getLogger(__name__).error("Book analysis queue error (%s)", type(exc).__name__)
            stop.wait(3)


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    logging.getLogger("httpx2").setLevel(logging.WARNING)
    logging.getLogger("httpcore2").setLevel(logging.WARNING)
    from app.schema_readiness import require_schema

    with SessionLocal() as db:
        require_schema(db.connection(), columns=True)
    judge = Judge0(get_settings())
    stop = Event()
    adjustments = None
    if get_settings().legacy_learning_enabled:
        adjustments = Thread(target=adjustment_loop, args=(SessionLocal, stop), daemon=True, name="route-adjustments")
        adjustments.start()
    books = Thread(target=book_loop, args=(SessionLocal, stop), daemon=True, name="book-analysis")
    books.start()
    try:
        while True:
            try:
                if not process_one(SessionLocal, judge):
                    time.sleep(1)
            except Exception:
                logging.exception("Worker database/queue error")
                time.sleep(3)
    finally:
        stop.set()
        if adjustments:
            adjustments.join(timeout=2)
        books.join(timeout=2)
        judge.close()


if __name__ == "__main__":
    main()
