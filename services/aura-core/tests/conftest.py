"""Test setup for Aura Core: the service src on sys.path, and the PostgreSQL test policy.

PostgreSQL-gated tests
----------------------
Tests that need PostgreSQL read one DSN variable each: ``AURA_*_DATABASE_URL`` (SQLAlchemy URL,
``postgresql+psycopg://...``) or ``AURA_*_POSTGRES_URL`` (libpq URL, ``postgresql://...``), for
example ``AURA_TEST_DATABASE_URL``; many also need ``AURA_TEST_DEPENDENCIES_ISOLATED=1``. A test
whose own body names such a variable gets the ``postgres`` marker (``-m "not postgres"``
deselects them). Markers registered in pyproject.toml: ``postgres``, ``docker``, ``integration``.

* Locally, without a DSN, they skip with a reason naming the variable (``-rs`` lists them).
* ``AURA_REQUIRE_DB=1`` (CI): a missing database is an error. The session stops when any DSN
  variable this tree names (or ``AURA_TEST_DEPENDENCIES_ISOLATED``) is unset, and a skip whose
  reason points at PostgreSQL fails the test. CI provisions one database per variable with
  ``.github/scripts/provision-test-databases.sh``.
* Disposable-DB profile: ``AURA_TEST_POSTGRES_ADMIN_URL`` is an admin DSN of a throwaway server,
  for example ``postgresql://postgres:postgres@127.0.0.1:55432/postgres`` after
  ``docker run --rm -d -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=postgres
  pgvector/pgvector:pg17``.
  The session drops and recreates one empty database ``t_<variable>`` per unset variable, exports
  the DSNs and ``AURA_TEST_DEPENDENCIES_ISOLATED=1``, and drops the databases at the end
  (``AURA_TEST_KEEP_DB=1`` keeps them). Never point it at a server holding data you want.
"""

from __future__ import annotations

import inspect
import os
import re
import sys
from collections.abc import Generator
from pathlib import Path

import pytest

TESTS_ROOT = Path(__file__).parent
sys.path.insert(0, str(TESTS_ROOT.parent / "src"))


# --- PostgreSQL test policy ------------------------------------------------------------------
# The same block lives in services/aura-observatory/tests/conftest.py (services share no code).

_DB_VARIABLE = re.compile(r"\bAURA_[A-Z0-9_]*(?:DATABASE_URL|POSTGRES_URL)\b")
_DB_SKIP = re.compile(r"(?i)postgres|_DATABASE_URL|_POSTGRES_URL|psycopg|alembic")
_NOT_DB_SKIP = re.compile(r"(?i)valkey|\bnats\b|jetstream|clickhouse")
_PROVISIONED: list[str] = []


def _db_variables() -> list[str]:
    """Every DSN variable this tree's tests read (the names CI provisions too)."""
    names = {"AURA_TEST_DATABASE_URL"}
    for path in TESTS_ROOT.rglob("*.py"):
        names |= set(_DB_VARIABLE.findall(path.read_text(encoding="utf-8", errors="replace")))
    return sorted(names)


def _database_name(variable: str) -> str:
    return f"t_{variable.lower()}"


def _provision(admin_url: str, variables: list[str]) -> None:
    """Disposable-DB profile: one fresh, empty database per unset variable."""
    import psycopg
    from psycopg.conninfo import conninfo_to_dict, make_conninfo

    params = conninfo_to_dict(admin_url)
    with psycopg.connect(admin_url, autocommit=True) as connection:
        for variable in variables:
            if os.environ.get(variable):
                continue
            name = _database_name(variable)
            connection.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
            connection.execute(f'CREATE DATABASE "{name}"')
            _PROVISIONED.append(name)
            dsn = make_conninfo(**{**params, "dbname": name})
            url = _libpq_url(dsn)
            if variable.endswith("_POSTGRES_URL"):
                os.environ[variable] = url
            else:
                os.environ[variable] = url.replace("postgresql://", "postgresql+psycopg://", 1)
    os.environ.setdefault("AURA_TEST_DEPENDENCIES_ISOLATED", "1")


def _libpq_url(dsn: str) -> str:
    from urllib.parse import quote

    from psycopg.conninfo import conninfo_to_dict

    p = conninfo_to_dict(dsn)
    auth = quote(str(p.get("user", "")), safe="")
    if p.get("password"):
        auth += ":" + quote(str(p["password"]), safe="")
    host = f"{p.get('host', '127.0.0.1')}:{p.get('port', 5432)}"
    return f"postgresql://{auth}@{host}/{p['dbname']}"


def pytest_configure(config: pytest.Config) -> None:
    variables = _db_variables()
    admin_url = os.environ.get("AURA_TEST_POSTGRES_ADMIN_URL")
    if admin_url:
        _provision(admin_url, variables)
    if os.environ.get("AURA_REQUIRE_DB") == "1":
        missing = [
            v for v in [*variables, "AURA_TEST_DEPENDENCIES_ISOLATED"] if not os.environ.get(v)
        ]
        if missing:
            raise pytest.UsageError(
                "AURA_REQUIRE_DB=1 but these database variables are not set: "
                + ", ".join(missing)
                + ". Provision them (CI: .github/scripts/provision-test-databases.sh) or set"
                " AURA_TEST_POSTGRES_ADMIN_URL to a disposable server."
            )


def pytest_unconfigure(config: pytest.Config) -> None:
    admin_url = os.environ.get("AURA_TEST_POSTGRES_ADMIN_URL")
    if not _PROVISIONED or not admin_url or os.environ.get("AURA_TEST_KEEP_DB") == "1":
        return
    import psycopg

    with psycopg.connect(admin_url, autocommit=True) as connection:
        for name in _PROVISIONED:
            connection.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """Mark tests whose own source names a DSN variable with `postgres` (heuristic)."""
    for item in items:
        function = getattr(item, "function", None)
        try:
            source = inspect.getsource(function) if function else ""
        except OSError, TypeError:
            source = ""
        if _DB_VARIABLE.search(source):
            item.add_marker(pytest.mark.postgres)


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(
    item: pytest.Item, call: pytest.CallInfo[None]
) -> Generator[None, pytest.TestReport, pytest.TestReport]:
    """With AURA_REQUIRE_DB=1 a database skip is a failure, not a skip."""
    report = yield
    if os.environ.get("AURA_REQUIRE_DB") != "1" or not report.skipped:
        return report
    if hasattr(report, "wasxfail"):
        return report
    longrepr = report.longrepr
    reason = longrepr[2] if isinstance(longrepr, tuple) else str(longrepr)
    if _DB_SKIP.search(reason) and not _NOT_DB_SKIP.search(reason):
        report.outcome = "failed"
        report.longrepr = f"AURA_REQUIRE_DB=1: a database test skipped instead of running: {reason}"
    return report


@pytest.fixture(autouse=True)
def _reset_warning_rate_limiter() -> Generator[None]:
    """Each test starts with a fresh shared rate limiter for swallowed-failure warnings."""
    from aura_core.platform.logging import DEFAULT_RATE_LIMITER

    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()
