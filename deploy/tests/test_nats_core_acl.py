"""The NATS ACL in deploy/docker/nats-entrypoint.sh must cover every subject Aura Core uses.

Every subject is collected from the Core source with the AST (string constants and
f-strings, hyphens included), not from one module, so a new publisher in the API, worker,
scheduler or a transport cannot be missed. Each subject must be allowed for the Core user
(``$normal_user``) in the direction Core uses it, with exact entries rather than new
wildcards, and every subject the outbox publishes through JetStream must be captured by
the ``AURA_RUNS`` stream that ``NatsOutbox`` configures.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
CORE = ROOT / "services/aura-core/src/aura_core"
ENTRYPOINT = ROOT / "deploy/docker/nats-entrypoint.sh"

SUBJECT = re.compile(r"^aura(\.[a-z0-9_-]+)+\.v[0-9]+$")
# Subjects owned by other NATS users (the evaluation runner and Observatory run evidence).
OTHER_USERS = re.compile(r"^aura\.evaluation\.")
# Wildcards the Core user already had; no new ones may be added.
ALLOWED_WILDCARDS = {
    "aura.runs.>",
    "aura.approvals.>",
    "aura.notifications.>",
    "aura.artifacts.>",
    "_INBOX.>",
}


def _user_permissions(user_variable: str) -> tuple[list[str], list[str], list[str]]:
    script = ENTRYPOINT.read_text(encoding="utf-8")
    block = script.split(f'user: "${user_variable}"', 1)[1]
    block = re.split(r'user: "\$[a-z_]+"', block, maxsplit=1)[0]

    def entries(kind: str, key: str) -> list[str]:
        match = re.search(rf"{kind}: \{{[^}}]*?{key}: \[(.*?)\]", block, re.S)
        return (
            []
            if match is None
            else [e.replace("\\$", "$") for e in re.findall(r'"([^"]+)"', match.group(1))]
        )

    return entries("publish", "allow"), entries("subscribe", "allow"), entries("publish", "deny")


def matches(pattern: str, subject: str) -> bool:
    have, want = pattern.split("."), subject.split(".")
    for index, token in enumerate(have):
        if token == ">":
            return len(want) > index
        if index >= len(want) or token not in ("*", want[index]):
            return False
    return len(have) == len(want)


def _string(node: ast.AST) -> str | None:
    """A constant, or an f-string with each placeholder replaced by the NATS token ``*``."""

    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        parts = []
        for value in node.values:
            if isinstance(value, ast.Constant) and isinstance(value.value, str):
                parts.append(value.value)
            else:
                parts.append("*")
        return "".join(parts)
    return None


def _trees() -> list[tuple[Path, ast.Module]]:
    return [
        (path, ast.parse(path.read_text(encoding="utf-8"))) for path in sorted(CORE.rglob("*.py"))
    ]


def core_subjects() -> set[str]:
    found = set()
    for _path, tree in _trees():
        for node in ast.walk(tree):
            value = _string(node)
            if value and SUBJECT.match(value):
                found.add(value)
    return found


def core_nats_subscriptions() -> set[str]:
    """Subjects passed to plain (non-JetStream) ``connection.subscribe(...)`` calls."""

    found = set()
    for _path, tree in _trees():
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == "subscribe"
            ):
                if node.args and (value := _string(node.args[0])) and value.startswith("aura."):
                    found.add(value)
    return found


def stream_subjects() -> set[str]:
    """Subjects AURA_RUNS captures: the run command plus every ``additional_subjects`` entry."""

    # A name resolves to the subject literals in its assigned expression: a module constant
    # (`TOPIC = "aura.x.v1"`) or a runtime lookup with a literal default
    # (`topic = str(getattr(public, "TOPIC", "aura.x.v1"))`).
    bound: dict[str, set[str]] = {}
    aliases: dict[str, set[str]] = {}
    for _path, tree in _trees():
        for node in ast.walk(tree):
            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                if node.value is None:
                    continue
                literals = {
                    v for n in ast.walk(node.value) if (v := _string(n)) and SUBJECT.match(v)
                }
                for target in targets:
                    if not isinstance(target, ast.Name):
                        continue
                    if literals:
                        bound.setdefault(target.id, set()).update(literals)
                    elif isinstance(node.value, ast.Name):
                        aliases.setdefault(target.id, set()).add(node.value.id)
    # Follow `name = OTHER_NAME` chains.
    changed = True
    while changed:
        changed = False
        for name, sources in aliases.items():
            resolved = set().union(*(bound.get(source, set()) for source in sources))
            if resolved - bound.get(name, set()):
                bound.setdefault(name, set()).update(resolved)
                changed = True
    subjects = {"aura.runs.execute.v1"}
    for _path, tree in _trees():
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.keyword)
                and node.arg == "additional_subjects"
                and isinstance(node.value, ast.Tuple)
            ):
                for element in node.value.elts:
                    value = _string(element)
                    if value is not None and SUBJECT.match(value):
                        subjects.add(value)
                    elif isinstance(element, ast.Name):
                        assert element.id in bound, (
                            f"cannot resolve additional_subjects entry {element.id}"
                        )
                        subjects |= bound[element.id]
    return subjects


def outbox_subjects() -> set[str]:
    """Subjects handed to the transactional outbox (``make_aggregate_command(<subject>, ...)``)."""

    found = set()
    for _path, tree in _trees():
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and getattr(node.func, "id", getattr(node.func, "attr", None))
                == "make_aggregate_command"
            ):
                if node.args and (value := _string(node.args[0])) and SUBJECT.match(value):
                    found.add(value)
    return found


CORE_PUBLISH, CORE_SUBSCRIBE, CORE_PUBLISH_DENY = _user_permissions("normal_user")


def test_scanner_finds_known_subjects_including_hyphenated_ones() -> None:
    subjects = core_subjects()
    assert {
        "aura.runs.execute.v1",
        "aura.automation.reminders.v1",
        "aura.automation.reminder-series.v1",
    } <= subjects
    assert "aura.runs.events.>" in core_nats_subscriptions() or "aura.runs.events.*" in {
        s.replace(">", "*") for s in core_nats_subscriptions()
    }


@pytest.mark.parametrize("subject", sorted(s for s in core_subjects() if not OTHER_USERS.match(s)))
def test_core_user_may_publish_every_core_subject(subject: str) -> None:
    assert any(matches(entry, subject) for entry in CORE_PUBLISH), (
        f"{subject} missing from the Core publish ACL"
    )
    assert not any(matches(entry, subject) for entry in CORE_PUBLISH_DENY), (
        f"{subject} is publish-denied"
    )


@pytest.mark.parametrize("subject", sorted(core_nats_subscriptions()))
def test_core_user_may_subscribe_to_every_plain_subscription(subject: str) -> None:
    concrete = subject.replace(">", "x").replace("*", "x")
    assert any(matches(entry, concrete) for entry in CORE_SUBSCRIBE), (
        f"{subject} missing from the Core subscribe ACL"
    )


@pytest.mark.parametrize(
    "subject", sorted(s for s in outbox_subjects() if not OTHER_USERS.match(s))
)
def test_every_outbox_subject_is_captured_by_the_aura_runs_stream(subject: str) -> None:
    captured = stream_subjects()
    assert any(matches(entry, subject) for entry in captured), (
        f"{subject} goes through the JetStream outbox, but no "
        "NatsOutbox(additional_subjects=...) adds it to AURA_RUNS, "
        "so the publish has no stream to land in"
    )


def test_core_acl_adds_no_new_wildcards() -> None:
    for entry in CORE_PUBLISH + CORE_SUBSCRIBE:
        if entry.endswith(">") or "*" in entry.split("."):
            assert entry in ALLOWED_WILDCARDS or re.fullmatch(
                r"\$JS\.ACK\.AURA_RUNS\.aura-core-[a-z-]+\.>", entry
            ), entry


def test_evaluation_subjects_belong_to_their_own_users() -> None:
    other_allow = set()
    for user in (
        "runner_user",
        "dispatch_user",
        "evaluation_runner_user",
        "evaluation_dispatch_user",
    ):
        try:
            publish, subscribe, _deny = _user_permissions(user)
        except IndexError:
            continue
        other_allow |= set(publish) | set(subscribe)
    for subject in sorted(s for s in core_subjects() if OTHER_USERS.match(s)):
        assert any(matches(entry, subject) for entry in other_allow) or not other_allow, subject
