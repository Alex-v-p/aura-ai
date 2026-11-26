"""Run the shared Garage bootstrap against a fake Garage CLI.

Every ``*-garage-bootstrap`` service in compose.yaml runs the same script
(``deploy/docker/garage-bootstrap.sh`` sourcing ``garage-bootstrap-lib.sh``)
and differs only in its environment. These helpers source the library exactly
as the entrypoint does, swap ``garage_cli`` for a fake, and pass the service's
own compose environment, so a test exercises the production logic with the
production parameters. No Docker daemon or secrets are needed.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

import yaml

ROOT = Path(__file__).parents[2]
LIB = ROOT / "deploy/docker/garage-bootstrap-lib.sh"
ENTRYPOINT = ROOT / "deploy/docker/garage-bootstrap.sh"
DOCKERFILE = ROOT / "deploy/docker/garage-bootstrap.Dockerfile"
SH = shutil.which("sh") or "/bin/sh"
PARSE_ERROR = "__AURA_GRANT_PARSE_ERROR__"
FAKE_BUCKET_ID = "0123456789abcdef"

BOOTSTRAP_SERVICES = (
    "aura-garage-bootstrap",
    "aura-artifacts-garage-bootstrap",
    "observatory-garage-bootstrap",
    "observatory-run-evidence-garage-bootstrap",
    "observatory-run-evidence-api-garage-bootstrap",
    "aura-evaluation-runner-garage-bootstrap",
    "observatory-api-garage-bootstrap",
    "observatory-judge-garage-bootstrap",
)
EXPECTED_FLAGS = {"read-write": "RW", "write-only": "W", "read-only": "R"}

_DEFAULT = re.compile(r"^\$\{([A-Z0-9_]+):?[-?](.*)\}$")

# A stateful fake of the Garage CLI subset the bootstrap uses. Permission
# flags follow allow/deny calls, so verification sees what Garage would.
# FAKE_FAIL names an operation prefix that fails while printing
# credential-bearing output, like the real CLI would echo its arguments.
FAKE_GARAGE = r"""#!/bin/sh
shift 2
state="$FAKE_STATE"
printf '%s\n' "$*" >> "$state/log"
if [ -n "${FAKE_FAIL:-}" ]; then
  case "$*" in
    "$FAKE_FAIL"*)
      printf 'credential-bearing stdout %s\n' "$*"
      printf 'credential-bearing stderr %s\n' "$*" >&2
      exit 1 ;;
  esac
fi
flags() {
  out=""
  for flag in R W O; do
    case "$(cat "$state/flags" 2>/dev/null)" in *"$flag"*) out="$out$flag" ;; esac
  done
  printf '%s' "$out"
}
case "$1 $2" in
  "status "|"status") exit 0 ;;
  "node id")
    [ "${FAKE_NO_NODE_ID:-0}" = 1 ] || printf 'fixturenode@127.0.0.1:3901\n'
    exit 0 ;;
  "layout show")
    cat "$state/layout" 2>/dev/null
    exit 0 ;;
  "layout assign") printf 'fixturenode\n' >> "$state/layout" ;;
  "layout apply") printf 'Current cluster layout version: 1\n' >> "$state/layout" ;;
  "key info")
    [ -f "$state/key" ] || exit 1
    printf 'Key name: fixture\n==== BUCKETS FOR THIS KEY ====\n'
    printf 'Permissions  ID  Global aliases  Local aliases\n'
    if [ -n "$(flags)" ]; then printf '%s  %s  %s\n' "$(flags)" "$FAKE_BUCKET_ID" "$FAKE_TARGET"; fi
    if [ -n "${FAKE_EXTRA_ROWS:-}" ]; then printf '%s\n' "$FAKE_EXTRA_ROWS"; fi
    exit 0 ;;
  "key import") : > "$state/key" ;;
  "bucket info")
    [ -f "$state/bucket" ] || exit 1
    printf 'Bucket: %s\n' "$FAKE_TARGET"
    if [ -n "$(flags)" ]; then printf '%s  %s  fixture\n' "$(flags)" "$(cat "$state/access")"; fi
    exit 0 ;;
  "bucket create") : > "$state/bucket" ;;
  "bucket allow"|"bucket deny")
    action="$2"
    shift 2
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --read) letter=R ;;
        --write) letter=W ;;
        --owner) letter=O ;;
        --key) printf '%s' "$2" > "$state/access"; shift; letter="" ;;
        *) letter="" ;;
      esac
      if [ -n "$letter" ]; then
        current="$(cat "$state/flags" 2>/dev/null || true)"
        if [ "$action" = allow ]; then
          printf '%s%s' "$current" "$letter" > "$state/flags"
        elif [ "${FAKE_IGNORE_DENY:-0}" != 1 ]; then
          printf '%s' "$current" | tr -d "$letter" > "$state/flags"
        fi
      fi
      shift
    done ;;
esac
exit 0
"""


def compose_services() -> dict[str, dict[str, Any]]:
    document = yaml.safe_load((ROOT / "compose.yaml").read_text(encoding="utf-8"))
    assert isinstance(document, dict)
    services = cast(dict[str, Any], document)["services"]
    assert isinstance(services, dict)
    return {str(name): cast(dict[str, Any], value) for name, value in services.items()}


def resolve_default(value: object) -> str:
    """Return the value Compose renders when no override variable is set."""
    text = str(value)
    match = _DEFAULT.match(text)
    return match.group(2) if match else text


def service_environment(service: str) -> dict[str, str]:
    environment = compose_services()[service]["environment"]
    assert isinstance(environment, dict)
    return {
        str(key): resolve_default(value)
        for key, value in cast(dict[str, object], environment).items()
    }


@dataclass(frozen=True)
class BootstrapRun:
    returncode: int
    stdout: str
    stderr: str
    operations: list[str]
    final_flags: str


def _posix(path: Path) -> str:
    return path.as_posix()


def run_bootstrap(
    service: str,
    *,
    access_key: str = "GK1111111111111111111111aa",
    secret_key: str = "fixture-secret-" + "0" * 49,
    key_exists: bool = False,
    bucket_exists: bool | None = None,
    initial_flags: str = "",
    extra_rows: str = "",
    fail: str = "",
    ignore_deny: bool = False,
    env: dict[str, str] | None = None,
    fake_garage: str = FAKE_GARAGE,
) -> BootstrapRun:
    """Run ``service``'s bootstrap with its compose environment and a fake Garage."""
    environment = {**service_environment(service), **(env or {})}
    target_var = environment["GARAGE_BOOTSTRAP_BUCKET_VAR"]
    if bucket_exists is None:
        bucket_exists = environment.get("GARAGE_BOOTSTRAP_BUCKET_MODE") == "existing"
    with tempfile.TemporaryDirectory(prefix="aura-garage-bootstrap-") as directory:
        root = Path(directory)
        state = root / "state"
        state.mkdir()
        (state / "log").write_text("", encoding="utf-8")
        if key_exists:
            (state / "key").write_text("", encoding="utf-8")
        if bucket_exists:
            (state / "bucket").write_text("", encoding="utf-8")
        if initial_flags:
            (state / "flags").write_text(initial_flags, encoding="utf-8")
            (state / "access").write_text(access_key, encoding="utf-8")
        fake = root / "garage"
        fake.write_text(fake_garage, encoding="utf-8", newline="\n")
        access_file = root / "access-key"
        secret_file = root / "secret-key"
        access_file.write_text(access_key + "\n", encoding="utf-8")
        secret_file.write_text(secret_key + "\n", encoding="utf-8")
        config = root / "garage.toml"
        config.write_text("config\n", encoding="utf-8")
        # The compose values name /run/secrets/<service-key>; point them at
        # the fixture files unless the test overrides them on purpose.
        environment.update(
            {
                "GARAGE_BOOTSTRAP_ACCESS_KEY_FILE": _posix(access_file),
                "GARAGE_BOOTSTRAP_SECRET_KEY_FILE": _posix(secret_file),
                **(env or {}),
            }
        )
        program = (
            "set -eu\n"
            f'. "{_posix(LIB)}"\n'
            f'garage_config="{_posix(config)}"\n'
            f'garage_cli() {{ "{_posix(Path(SH))}" "{_posix(fake)}" '
            '--config "$garage_config" "$@"; }\n'
            "garage_bootstrap_main\n"
        )
        result = subprocess.run(
            [SH, "-c", program],
            env={
                **os.environ,
                **environment,
                "FAKE_STATE": _posix(state),
                "FAKE_TARGET": environment.get(target_var, ""),
                "FAKE_BUCKET_ID": FAKE_BUCKET_ID,
                "FAKE_EXTRA_ROWS": extra_rows,
                "FAKE_FAIL": fail,
                "FAKE_IGNORE_DENY": "1" if ignore_deny else "0",
            },
            text=True,
            capture_output=True,
            check=False,
            timeout=30,
        )
        operations = (state / "log").read_text(encoding="utf-8").splitlines()
        flags_file = state / "flags"
        flags = flags_file.read_text(encoding="utf-8") if flags_file.exists() else ""
    ordered = "".join(letter for letter in "RWO" if letter in flags)
    return BootstrapRun(result.returncode, result.stdout, result.stderr, operations, ordered)


def _lib_call(
    function: str, *args: str, env: dict[str, str] | None = None
) -> subprocess.CompletedProcess[str]:
    quoted = " ".join(f'"${{ARG{index}}}"' for index in range(len(args)))
    program = f'set -eu\n. "{_posix(LIB)}"\n{function} {quoted}\n'
    return subprocess.run(
        [SH, "-c", program],
        env={
            **os.environ,
            **(env or {}),
            **{f"ARG{index}": value for index, value in enumerate(args)},
        },
        text=True,
        capture_output=True,
        check=False,
        timeout=10,
    )


def parse_key_info(key_info: str, expected: str) -> list[str]:
    """Run the production ``extract_authorized_buckets`` on ``key_info``."""
    result = _lib_call("extract_authorized_buckets", key_info, expected)
    assert result.returncode == 0, result.stderr
    return [line for line in result.stdout.splitlines() if line]


def permission_flags(bucket_info: str, access_key: str) -> subprocess.CompletedProcess[str]:
    """Run the production ``extract_permission_flags`` on ``bucket_info``."""
    return _lib_call("extract_permission_flags", bucket_info, access_key)


def key_info_table(*rows: str) -> str:
    return "\n".join(
        (
            "==== BUCKETS FOR THIS KEY ====",
            "Permissions ID Global aliases Local aliases",
            *rows,
        )
    )
