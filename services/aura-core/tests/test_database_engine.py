"""The shared async engine must never render bound parameters into error text.

``unhandled_exception_handler`` logs exceptions with ``exc_info``; a DB error rendered with
its parameters would put owner content (memory text, reminder titles) into operator logs.
"""

from __future__ import annotations

import asyncio

from aura_core.platform.database.engine import make_engine
from sqlalchemy.exc import StatementError

DATABASE_URL = "postgresql+psycopg://aura:aura@127.0.0.1:1/aura"
SECRET_PARAM = "owner memory: allergic to penicillin"


def test_make_engine_hides_bound_parameters() -> None:
    engine = make_engine(DATABASE_URL)
    try:
        assert engine.sync_engine.hide_parameters is True
    finally:
        asyncio.run(engine.dispose())


def test_statement_errors_from_engine_omit_parameters() -> None:
    engine = make_engine(DATABASE_URL)
    try:
        error = StatementError(
            "boom",
            "INSERT INTO memories (content) VALUES (%(content)s)",
            {"content": SECRET_PARAM},
            ValueError("driver failure"),
            hide_parameters=engine.sync_engine.hide_parameters,
        )
        rendered = str(error)
        assert SECRET_PARAM not in rendered
        assert "hidden due to hide_parameters=True" in rendered
        # The SQL statement itself stays diagnosable.
        assert "INSERT INTO memories" in rendered
    finally:
        asyncio.run(engine.dispose())
