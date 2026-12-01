"""Create the ordinary, non-admin Authentik test user and its Aura principal row."""

from __future__ import annotations

import os
import secrets
import stat
import subprocess
import sys
from pathlib import Path

from .sqlutil import lit
from .stack import (
    TEST_USER_NAME,
    TEST_USER_USERNAME,
    Stack,
    authentik_shell,
    psql,
)

_USER_SCRIPT = """
from authentik.core.models import User

username = {username!r}
display_name = {display_name!r}
password = {password!r}
user = User.objects.filter(username=username).first()
if user is None:
    user = User(username=username, name=display_name, is_active=True)
    user.set_password(password)
    user.save()
else:
    # This user belongs to the demo seed, so its password may follow the file.
    changed = []
    if user.name != display_name:
        user.name = display_name
        changed.append("name")
    if not user.is_active:
        user.is_active = True
        changed.append("is_active")
    if not user.check_password(password):
        user.set_password(password)
        changed.append("password")
    if changed:
        user.save()
group_names = list(user.groups.values_list("name", flat=True))
if group_names:
    raise SystemExit("the test user must not belong to any Authentik group")
print("AURA_TEST_USER_SUBJECT=" + str(user.uid))
"""


def _restrict_to_owner(path) -> None:
    """Owner-only permissions: chmod on POSIX, an owner-only ACL on Windows."""

    if os.name != "nt":
        os.chmod(path, 0o600)
        return
    user = os.environ.get("USERNAME", "")
    if user:
        subprocess.run(
            ["icacls", str(path), "/inheritance:r", "/grant:r", f"{user}:F"],
            capture_output=True,
            check=False,
        )


def _validate_password_file(path: Path) -> str:
    metadata = os.lstat(path)
    if stat.S_ISLNK(metadata.st_mode) or not stat.S_ISREG(metadata.st_mode):
        raise SystemExit("the test password path must be a regular file")
    if os.name != "nt" and (metadata.st_mode & 0o077 or not metadata.st_mode & 0o400):
        raise SystemExit("the test password file must be owner-readable only")
    value = path.read_text(encoding="utf-8").strip()
    if not value:
        raise SystemExit("the test password file is empty")
    return value


def ensure_test_password(stack: Stack) -> str:
    """Return the test user's password, creating the owner-only file when absent."""

    path = stack.test_password_file
    path.parent.mkdir(parents=True, exist_ok=True)
    if os.path.lexists(path):
        return _validate_password_file(path)
    value = secrets.token_urlsafe(32)
    flags = (
        os.O_WRONLY
        | os.O_CREAT
        | os.O_EXCL
        | getattr(os, "O_NOFOLLOW", 0)
        | getattr(os, "O_BINARY", 0)
    )
    descriptor = os.open(path, flags, 0o600)
    with os.fdopen(descriptor, "wb") as handle:
        handle.write((value + "\n").encode("utf-8"))
    _restrict_to_owner(path)
    return value


def ensure_test_user(stack: Stack) -> str:
    """Create or reconcile the Authentik test user and its Aura principal row."""

    password = ensure_test_password(stack)
    script = _USER_SCRIPT.format(
        username=TEST_USER_USERNAME, display_name=TEST_USER_NAME, password=password
    )
    output = authentik_shell(stack, script)
    subject = ""
    for line in output.splitlines():
        if line.startswith("AURA_TEST_USER_SUBJECT="):
            subject = line.partition("=")[2].strip()
    if not subject:
        raise RuntimeError("Authentik did not confirm the test user")
    issuer = "http://authentik.localhost:9000/application/o/aura-web/"
    # Mirror what a sign-in would record. Aura authorizes only the configured
    # owner subject, so this principal stays an ordinary, non-owner identity.
    psql(
        stack,
        "aura-core-postgres",
        "insert into principals (id, issuer, subject, display_name, created_at) "
        f"select gen_random_uuid(), {lit(issuer)}, {lit(subject)}, {lit(TEST_USER_NAME)}, now() "
        f"where not exists (select 1 from principals where issuer = {lit(issuer)} "
        f"and subject = {lit(subject)});",
    )
    print(
        f"test user ready: {TEST_USER_USERNAME} (password in {stack.test_password_file.name})",
        file=sys.stderr,
    )
    return subject
