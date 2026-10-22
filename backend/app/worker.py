import logging
import time
from app.adapters.judge0 import Judge0
from app.config import get_settings
from app.db import SessionLocal
from app.services.judging import process_one


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    judge = Judge0(get_settings())
    try:
        while True:
            try:
                if not process_one(SessionLocal, judge):
                    time.sleep(1)
            except Exception:
                logging.exception("Worker database/queue error")
                time.sleep(3)
    finally:
        judge.close()


if __name__ == "__main__":
    main()
