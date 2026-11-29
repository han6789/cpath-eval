import logging
import signal
from threading import Event, Thread
from app.adapters.judge0 import Judge0
from app.config import get_settings
from app.db import SessionLocal
from app.services.judging import process_one
from app.services.book_analysis import process_next as process_book
from app.services.course_plans import process_next as process_plan
from app.services.course_bodies import process_next as process_body
from app.services.engine_graph import process_next as process_graph


def book_loop(factory, stop):
    """Rotate SQL lanes after every attempt, including busy or failing lanes."""
    lanes = (("body", process_body), ("plan", process_plan), ("book", process_book), ("graph", process_graph))
    cursor = 0
    while not stop.is_set():
        worked, failed = False, False
        for _ in lanes:
            if stop.is_set():
                break
            name, process = lanes[cursor]
            cursor = (cursor + 1) % len(lanes)
            try:
                if process(factory):
                    worked = True
                    break
            except Exception as exc:
                # Never log provider payloads, credentials, source code or hidden cases.
                logging.getLogger(__name__).error("Model queue %s error (%s)", name, type(exc).__name__)
                failed = True
        if not worked and not stop.is_set():
            stop.wait(3 if failed else 1)


def run_worker(factory, judge, stop, *, drain_timeout=630):
    """Keep Judge0 independent; stop claiming work and drain the active batch."""
    books = Thread(target=book_loop, args=(factory, stop), daemon=True, name="book-analysis")
    books.start()
    try:
        while not stop.is_set():
            try:
                if not process_one(factory, judge):
                    stop.wait(1)
            except Exception as exc:
                logging.getLogger(__name__).error("Judge0 queue error (%s)", type(exc).__name__)
                stop.wait(3)
    finally:
        stop.set()
        books.join(timeout=drain_timeout)
        if books.is_alive():
            logging.getLogger(__name__).warning(
                "Model queue drain timed out; unfinished SQL task leases and cost reservations remain for recovery"
            )
        judge.close()


def install_stop_handlers(stop):
    """Signals request a drain instead of interrupting a committed external call."""
    previous = {}

    def request_stop(signum, frame):
        stop.set()

    for signum in (signal.SIGINT, signal.SIGTERM):
        previous[signum] = signal.signal(signum, request_stop)
    return previous


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    logging.getLogger("httpx2").setLevel(logging.WARNING)
    logging.getLogger("httpcore2").setLevel(logging.WARNING)
    from app.schema_readiness import require_schema

    stop = Event()
    previous = install_stop_handlers(stop)
    try:
        with SessionLocal() as db:
            require_schema(db.connection(), columns=True)
        if stop.is_set():
            return
        settings = get_settings()
        run_worker(
            SessionLocal,
            Judge0(settings),
            stop,
            drain_timeout=max(150, settings.knowledge_engine_timeout_seconds + 30),
        )
    finally:
        for signum, handler in previous.items():
            signal.signal(signum, handler)


if __name__ == "__main__":
    main()
