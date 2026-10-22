from alembic.config import Config
from alembic import command
from app.config import get_settings
from app.db import SessionLocal
from seed.import_data import import_seed


def main():
    command.upgrade(Config("alembic.ini"), "head")
    settings = get_settings()
    with SessionLocal() as db:
        print(import_seed(db, demo=settings.allow_demo_accounts, password=settings.demo_password))


if __name__ == "__main__":
    main()
