"""Put a shared disposable test database into a known state.

Several tests share ``AURA_TEST_DATABASE_URL``. Some build the schema from the ORM mappings and
some need the Alembic head, so each of them starts from an empty ``public`` schema instead of
whatever the previous test left behind. Only call this with a DSN that the test has already
accepted as disposable (``AURA_TEST_DEPENDENCIES_ISOLATED=1``).
"""

from __future__ import annotations

from sqlalchemy import create_engine, text


def reset_database(url: str) -> None:
    """Drop everything in ``public`` and recreate the extension the mappings need."""

    engine = create_engine(url)
    try:
        with engine.begin() as connection:
            connection.execute(text("DROP SCHEMA public CASCADE"))
            connection.execute(text("CREATE SCHEMA public"))
            connection.execute(text("CREATE EXTENSION vector"))
    finally:
        engine.dispose()


def migrate_fresh_database(url: str) -> None:
    """Reset the database and upgrade it to the current Alembic head."""

    from alembic import command
    from aura_core.entrypoints.cli import alembic_config
    from aura_core.platform.auth import Settings

    reset_database(url)
    command.upgrade(alembic_config(Settings(database_url=url)), "head")
