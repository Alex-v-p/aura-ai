"""The NATS ACL in deploy/docker/nats-entrypoint.sh must cover every subject Aura Core uses.

Every subject is collected from the Core source with the AST (string constants and
f-strings, hyphens included), not from one module, so a new publisher in the API, worker,
scheduler or a transport cannot be missed. Each subject must be allowed for the Core user
(``$normal_user``) in the direction Core uses it, with exact entries rather than new
wildcards, and every subject the outbox publishes through JetStream must be captured by
the ``AURA_RUNS`` stream that EVERY ``NatsOutbox`` configures. Outbox topics are found at
every ``OutboxCommand(...)`` and ``make_*_command(topic, ...)`` call site and must resolve
statically; an unresolvable topic fails the test instead of being skipped.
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


class Resolver:
    """Resolve an expression to the NATS subjects it can hold, across all Core modules.

    Handles literals, f-strings, module constants, ``name = OTHER`` aliases, attribute
    access (``memory_public.MEMORY_PROCESSING_TOPIC``), tuples and runtime lookups with a
    literal default (``str(getattr(public, "TOPIC", "aura.x.v1"))``). ``None`` means the
    expression cannot be resolved statically.
    """

    def __init__(self) -> None:
        self.assigned: dict[str, list[ast.expr]] = {}
        for _path, tree in _trees():
            for node in ast.walk(tree):
                if isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None:
                    targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                    for target in targets:
                        if isinstance(target, ast.Name):
                            self.assigned.setdefault(target.id, []).append(node.value)

    def resolve(self, node: ast.expr, seen: frozenset[str] = frozenset()) -> set[str] | None:
        value = _string(node)
        if value is not None:
            return {value} if SUBJECT.match(value) else None
        if isinstance(node, (ast.Tuple, ast.List)):
            parts = [self.resolve(element, seen) for element in node.elts]
            return None if any(part is None for part in parts) else set().union(*parts)
        name = (
            node.id
            if isinstance(node, ast.Name)
            else node.attr
            if isinstance(node, ast.Attribute)
            else None
        )
        if name is not None:
            if name in seen or name not in self.assigned:
                return None
            found: set[str] = set()
            for value_node in self.assigned[name]:
                resolved = self.resolve(value_node, seen | {name})
                if resolved:
                    found |= resolved
            return found or None
        # Calls such as str(getattr(x, "TOPIC", "aura.x.v1")): the subject literals inside.
        literals = {v for n in ast.walk(node) if (v := _string(n)) and SUBJECT.match(v)}
        return literals or None


RESOLVER = Resolver()
RUN_COMMAND_SUBJECT = "aura.runs.execute.v1"  # NatsOutbox's default ``subject``


def _call_name(node: ast.Call) -> str | None:
    return getattr(node.func, "id", getattr(node.func, "attr", None))


def _argument(node: ast.Call, index: int, keyword: str) -> ast.expr | None:
    for item in node.keywords:
        if item.arg == keyword:
            return item.value
    return node.args[index] if len(node.args) > index else None


FunctionNode = ast.FunctionDef | ast.AsyncFunctionDef


def _params(function: FunctionNode) -> list[str]:
    return [
        arg.arg for arg in function.args.posonlyargs + function.args.args + function.args.kwonlyargs
    ]


def _enclosing_functions(tree: ast.Module) -> dict[ast.AST, FunctionNode | None]:
    """Map every node to its innermost enclosing function (None at module level)."""

    owner: dict[ast.AST, FunctionNode | None] = {}

    def visit(node: ast.AST, current: FunctionNode | None) -> None:
        for child in ast.iter_child_nodes(node):
            owner[child] = current
            visit(
                child,
                child if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)) else current,
            )

    visit(tree, None)
    return owner


def _wrapper_argument(node: ast.Call, wrapper: tuple[str, int, bool]) -> ast.expr | None:
    """The expression a caller passes for a wrapper's topic parameter."""

    param, index, is_method = wrapper
    for item in node.keywords:
        if item.arg == param:
            return item.value
    position = index - 1 if is_method and isinstance(node.func, ast.Attribute) else index
    return node.args[position] if 0 <= position < len(node.args) else None


def _topic_wrappers() -> dict[str, tuple[str, int, bool]]:
    """Functions that pass one of their own parameters into an outbox topic position.

    ``name -> (parameter, positional index, is_method)``. A function is a wrapper when that
    parameter reaches ``OutboxCommand``'s topic, or another wrapper's topic parameter, so
    wrappers of wrappers are found too. Their callers are then scanned with that parameter.
    """

    functions = [
        (function, _params(function))
        for _path, tree in _trees()
        for function in ast.walk(tree)
        if isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef))
    ]
    wrappers: dict[str, tuple[str, int, bool]] = {}
    candidates: dict[str, set[tuple[str, int, bool]]] = {}
    changed = True
    while changed:
        changed = False
        for function, params in functions:
            for node in ast.walk(function):
                if not isinstance(node, ast.Call):
                    continue
                name = _call_name(node)
                if name == "OutboxCommand":
                    topic = _argument(node, 1, "topic")
                elif name in wrappers:
                    topic = _wrapper_argument(node, wrappers[name])
                else:
                    continue
                if isinstance(topic, ast.Name) and topic.id in params:
                    is_method = bool(params) and params[0] in {"self", "cls"}
                    signature = (topic.id, params.index(topic.id), is_method)
                    seen = candidates.setdefault(function.name, set())
                    if signature not in seen:
                        seen.add(signature)
                        changed = True
                    wrappers.setdefault(function.name, signature)
                    break
    # Wrappers are matched at call sites by bare name. Same-named wrappers that take the
    # topic in different positions would be read at the wrong argument, so they must agree.
    AMBIGUOUS_WRAPPERS.update(
        {name: sorted(found) for name, found in candidates.items() if len(found) > 1}
    )
    return wrappers


AMBIGUOUS_WRAPPERS: dict[str, list[tuple[str, int, bool]]] = {}


def outbox_topics() -> tuple[dict[str, set[str]], list[str]]:
    """Every subject handed to the transactional outbox, by call site; plus unresolved ones.

    A call site passes a topic to ``OutboxCommand(id, topic, ...)`` directly or to a wrapper
    (any function whose own parameter reaches a topic position, e.g.
    ``make_aggregate_command(topic, ...)``). Inside a wrapper that parameter is a pass-through;
    its callers are scanned instead. The consumer that rebuilds commands from its own
    ``self.subject`` is the only other call site allowed to stay unresolved.
    """

    wrappers = _topic_wrappers()
    topics: dict[str, set[str]] = {}
    unresolved: list[str] = []
    for path, tree in _trees():
        enclosing = _enclosing_functions(tree)
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            name = _call_name(node)
            if name == "OutboxCommand":
                topic = _argument(node, 1, "topic")
            elif name in wrappers:
                topic = _wrapper_argument(node, wrappers[name])
            else:
                continue
            if topic is None:
                continue
            where = f"{path.relative_to(ROOT).as_posix()}:{node.lineno}"
            function = enclosing.get(node)
            if (
                isinstance(topic, ast.Name)
                and function is not None
                and topic.id in _params(function)
            ):
                if wrappers.get(function.name, ("",))[0] == topic.id:
                    continue  # the wrapper's own pass-through; its callers are scanned
                unresolved.append(f"{where} {topic.id} (parameter of {function.name})")
                continue
            if isinstance(topic, ast.Attribute) and ast.unparse(topic) == "self.subject":
                continue  # consumer re-creating commands for its configured subject
            resolved = RESOLVER.resolve(topic)
            if resolved is None:
                unresolved.append(f"{where} {ast.unparse(topic)}")
            else:
                for subject in resolved:
                    topics.setdefault(subject, set()).add(where)
    return topics, unresolved


def stream_constructions() -> list[tuple[str, set[str] | None]]:
    """Each ``NatsOutbox(...)``: its location and the subjects its stream will capture."""

    found = []
    for path, tree in _trees():
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and _call_name(node) == "NatsOutbox":
                where = f"{path.relative_to(ROOT).as_posix()}:{node.lineno}"
                subject = _argument(node, 1, "subject")
                subjects = {RUN_COMMAND_SUBJECT} if subject is None else RESOLVER.resolve(subject)
                extra = _argument(node, 2, "additional_subjects")
                extra_subjects = set() if extra is None else RESOLVER.resolve(extra)
                found.append(
                    (
                        where,
                        None
                        if subjects is None or extra_subjects is None
                        else subjects | extra_subjects,
                    )
                )
    return found


OUTBOX_TOPICS, UNRESOLVED_OUTBOX_TOPICS = outbox_topics()
STREAMS = stream_constructions()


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


def test_every_outbox_topic_is_resolved() -> None:
    assert not UNRESOLVED_OUTBOX_TOPICS, (
        "outbox topics the scan cannot resolve (make them a constant or literal): "
        + "; ".join(UNRESOLVED_OUTBOX_TOPICS)
    )


def test_wrapper_detection_follows_any_parameter_name_and_wrappers_of_wrappers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    source = (
        "SUBJECT = 'aura.synthetic.events.v1'\n"
        "def emit(command_id, subject):\n"
        "    return OutboxCommand(command_id, subject, None)\n"
        "class Stage:\n"
        "    def publish(self, item, channel):\n"
        "        return emit(item, channel)\n"
        "def caller(stage):\n"
        "    stage.publish(1, SUBJECT)\n"
        "    emit(2, 'aura.synthetic.direct.v1')\n"
        "def leaky(subject):\n"
        "    OutboxCommand(3, subject.lower(), None)\n"
    )
    module = ast.parse(source)
    fake = ROOT / "services/aura-core/src/aura_core/_synthetic.py"
    monkeypatch.setattr(__import__(__name__), "_trees", lambda: [(fake, module)])
    monkeypatch.setattr(__import__(__name__), "RESOLVER", Resolver())
    wrappers = _topic_wrappers()
    assert wrappers["emit"] == ("subject", 1, False)
    assert wrappers["publish"] == ("channel", 2, True)
    topics, unresolved = outbox_topics()
    assert set(topics) == {"aura.synthetic.events.v1", "aura.synthetic.direct.v1"}
    assert len(unresolved) == 1 and "subject.lower()" in unresolved[0]


def test_same_named_outbox_wrappers_take_the_topic_in_the_same_position() -> None:
    _topic_wrappers()
    assert not AMBIGUOUS_WRAPPERS, (
        "same-named outbox wrappers take the topic at different positions; rename one so "
        f"callers are read correctly: {AMBIGUOUS_WRAPPERS}"
    )


def test_ambiguous_wrapper_names_are_detected(monkeypatch: pytest.MonkeyPatch) -> None:
    source = (
        "def make(command_id, topic):\n"
        "    return OutboxCommand(command_id, topic, None)\n"
        "class Other:\n"
        "    def make(self, topic, command_id):\n"
        "        return OutboxCommand(command_id, topic, None)\n"
    )
    fake = ROOT / "services/aura-core/src/aura_core/_synthetic.py"
    monkeypatch.setattr(__import__(__name__), "_trees", lambda: [(fake, ast.parse(source))])
    monkeypatch.setattr(__import__(__name__), "AMBIGUOUS_WRAPPERS", {})
    _topic_wrappers()
    module = __import__(__name__)
    assert set(module.AMBIGUOUS_WRAPPERS) == {"make"}


def test_scan_finds_the_known_outbox_topics() -> None:
    # Regression guard for the scanner itself: these reach the outbox through a direct
    # OutboxCommand(topic=...), a make_*_command wrapper, an aggregate command and a
    # constant imported from another module.
    assert {
        "aura.artifacts.generated.events.v1",
        "aura.automation.reminder-series.v1",
        "aura.knowledge.documents.process.v1",
        "aura.runs.resume.v1",
        "aura.execution.task_source_invalidated.v1",
    } <= set(OUTBOX_TOPICS)
    assert len(STREAMS) >= 2, STREAMS


@pytest.mark.parametrize("where", [where for where, _subjects in STREAMS])
def test_every_nats_outbox_stream_captures_every_outbox_topic(where: str) -> None:
    """The API and the worker share one outbox table and one stream: each must ensure every
    topic, or the dispatcher retries an uncapturable row forever and blocks the rows behind it."""

    subjects = dict(STREAMS)[where]
    assert subjects is not None, f"{where}: cannot resolve the stream subjects statically"
    missing = sorted(
        f"{topic} (from {', '.join(sorted(sites))})"
        for topic, sites in OUTBOX_TOPICS.items()
        if not OTHER_USERS.match(topic) and not any(matches(entry, topic) for entry in subjects)
    )
    assert not missing, f"{where} does not add these outbox topics to AURA_RUNS: " + "; ".join(
        missing
    )


@pytest.mark.parametrize("subject", sorted(s for s in OUTBOX_TOPICS if not OTHER_USERS.match(s)))
def test_core_user_may_publish_every_outbox_topic(subject: str) -> None:
    assert any(matches(entry, subject) for entry in CORE_PUBLISH), (
        f"{subject} missing from the Core publish ACL"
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
