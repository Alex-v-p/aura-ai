"""Local-stack discovery, safety guard and container helpers for the demo seed.

Everything here talks to the disposable local-http Compose project only. The
guard refuses to run unless the generated ``.env.local-http`` overlay exists and
points at the fixed ``*.localhost`` origins.
"""

from __future__ import annotations

import json
import os
import subprocess
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path

AURA_ORIGIN = "http://aura.localhost:4200"
AUTHENTIK_ORIGIN = "http://authentik.localhost:9000"
OBSERVATORY_ORIGIN = "http://observatory.localhost:4300"
DEFAULT_PROJECT = "aura"
OWNER_USERNAME = "aura-owner"
TEST_USER_USERNAME = "aura-test-user"
TEST_USER_NAME = "Aura Test User"


class SeedRefused(SystemExit):
    """Raised when the target is not the local-http stack."""

    def __init__(self, reason: str) -> None:
        super().__init__(f"demo seed refused: {reason}")


def read_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        values[key.strip()] = value.strip()
    return values


@dataclass(frozen=True)
class Stack:
    root: Path
    project: str
    owner_subject: str
    owner_password_file: Path
    test_password_file: Path

    @property
    def secrets_dir(self) -> Path:
        return self.root / ".secrets"


LOCAL_DOCKER_CONTEXTS = {"default", "desktop-linux"}
LOCAL_COMPOSE_FILE = "deploy/compose/local-http.yaml"


def check_docker_target(environ: Mapping[str, str], context_show: Callable[[], str]) -> None:
    """Refuse a remote Docker daemon or a non-default Docker context."""

    host = environ.get("DOCKER_HOST", "").strip()
    if host and not host.startswith(("unix://", "npipe://")):
        raise SeedRefused("DOCKER_HOST points at a non-local Docker daemon")
    named = environ.get("DOCKER_CONTEXT", "").strip() or context_show().strip()
    if named not in LOCAL_DOCKER_CONTEXTS:
        raise SeedRefused(f"Docker context {named!r} is not the local default context")


def _context_show() -> str:
    try:
        return _docker(["context", "show"])
    except (RuntimeError, OSError) as error:
        raise SeedRefused("could not determine the Docker context") from error


def guard_local_http_stack(
    root: Path,
    project: str = DEFAULT_PROJECT,
    *,
    context_show: Callable[[], str] | None = None,
) -> Stack:
    """Return the stack description or refuse with a clear reason."""

    check_docker_target(os.environ, context_show or _context_show)

    overlay = read_env_file(root / ".env.local-http")
    if not overlay:
        raise SeedRefused(
            f"{root / '.env.local-http'} is missing; start the stack with "
            "deploy/compose/local-http.sh up first"
        )
    expected = {
        "AURA_PUBLIC_ORIGIN": AURA_ORIGIN,
        "AURA_OIDC_ISSUER": f"{AUTHENTIK_ORIGIN}/application/o/aura-web/",
        "AURA_SECURE_COOKIES": "false",
    }
    for key, value in expected.items():
        if overlay.get(key) != value:
            raise SeedRefused(f"{key} is not the local-http value; this is not the local stack")
    subject = overlay.get("AURA_OWNER_SUBJECT", "")
    if not subject or subject == "bootstrap-pending":
        raise SeedRefused("the local owner has not been bootstrapped yet")
    owner_file = (
        overlay.get("AUTHENTIK_OWNER_PASSWORD_FILE") or "./.secrets/authentik-owner-password"
    )
    owner_path = Path(owner_file) if Path(owner_file).is_absolute() else root / owner_file
    return Stack(
        root=root,
        project=project,
        owner_subject=subject,
        owner_password_file=owner_path,
        test_password_file=root / ".secrets" / "test-user-password",
    )


def _docker(args: list[str], *, stdin: str | None = None, check: bool = True) -> str:
    result = subprocess.run(
        ["docker", *args],
        input=stdin,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
        env={**os.environ, "MSYS_NO_PATHCONV": "1"},
    )
    if check and result.returncode != 0:
        raise RuntimeError(f"docker {args[0]} failed: {result.stderr.strip()[:500]}")
    return result.stdout


def container_for(stack: Stack, service: str) -> str:
    """Resolve the running container of a service in the local Compose project."""

    output = _docker(
        [
            "ps",
            "--filter",
            f"label=com.docker.compose.project={stack.project}",
            "--filter",
            f"label=com.docker.compose.service={service}",
            "--filter",
            "status=running",
            "--format",
            '{{.Names}}|{{.Label "com.docker.compose.project.config_files"}}',
        ]
    ).splitlines()
    for line in output:
        name, _, config_files = line.partition("|")
        if LOCAL_COMPOSE_FILE in config_files.replace("\\", "/"):
            return name
    if output:
        raise SeedRefused(
            f"service {service} was not started with {LOCAL_COMPOSE_FILE}; "
            "this is not the local-http stack"
        )
    raise SeedRefused(f"service {service} is not running in compose project {stack.project}")


def psql(stack: Stack, service: str, sql: str, *, tuples: bool = True) -> str:
    """Run SQL as the database's own superuser inside a local Postgres container."""

    container = container_for(stack, service)
    flags = "-At" if tuples else ""
    return _docker(
        [
            "exec",
            "-i",
            container,
            "sh",
            "-c",
            f'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 {flags}',
        ],
        stdin=sql,
    )


def psql_json(stack: Stack, service: str, query: str) -> list[dict[str, object]]:
    out = psql(stack, service, f"select coalesce(json_agg(t), '[]'::json) from ({query}) t;")
    return json.loads(out.strip() or "[]")


AUTHENTIK_SHELL = (
    'export AUTHENTIK_POSTGRESQL__PASSWORD="$(cat /run/secrets/authentik-database-password)";'
    'export AUTHENTIK_SECRET_KEY="$(cat /run/secrets/authentik-secret-key)";'
    'export AUTHENTIK_REDIS__PASSWORD="$(cat /run/secrets/authentik-valkey-password)";'
    "exec ak shell"
)


def authentik_shell(stack: Stack, script: str) -> str:
    """Run a Python script in Authentik's Django shell; the script arrives on stdin."""

    container = container_for(stack, "authentik-server")
    return _docker(["exec", "-i", container, "sh", "-ec", AUTHENTIK_SHELL], stdin=script)
