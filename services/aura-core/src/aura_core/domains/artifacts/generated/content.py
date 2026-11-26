"""Content rules for generated artifacts: errors, validation and canonical bytes.

These pure helpers back ``public.py``; consumers import them from there.
"""

from __future__ import annotations

import hashlib
import html
import json
import re

MAX_ARTIFACT_BYTES = 10_000_000
MAX_PREVIEW_CHARS = 262_144
MAX_TITLE_LENGTH = 300
MAX_FILENAME_LENGTH = 180
OWNER_RE = re.compile(r"^[^\x00\n\r]{1,1024}$")
COMPONENT_RE = re.compile(r"^aura\.[a-z0-9_.]+@[1-9][0-9]*$")
MEDIA_TYPES = frozenset(
    {
        "text/markdown; charset=utf-8",
        "text/plain; charset=utf-8",
        "application/json",
    }
)
KINDS = frozenset(
    {"research_report", "research_source_manifest", "generated_text", "generated_data"}
)


class GeneratedArtifactError(RuntimeError):
    pass


class GeneratedArtifactValidationError(GeneratedArtifactError, ValueError):
    pass


class GeneratedArtifactNotFound(GeneratedArtifactError):
    pass


class GeneratedArtifactConflict(GeneratedArtifactError):
    pass


class GeneratedArtifactStorageError(GeneratedArtifactError):
    pass


class GeneratedArtifactCleanupError(GeneratedArtifactError):
    pass


def _owner(issuer: str, subject: str) -> tuple[str, str]:
    if not OWNER_RE.fullmatch(issuer) or not OWNER_RE.fullmatch(subject):
        raise GeneratedArtifactValidationError("invalid owner identity")
    return issuer, subject


def _media_type(value: str) -> str:
    if value not in MEDIA_TYPES:
        raise GeneratedArtifactValidationError("unsupported generated artifact media type")
    return value


def _kind(value: str) -> str:
    if value not in KINDS:
        raise GeneratedArtifactValidationError("unsupported generated artifact kind")
    return value


def _title(value: str) -> str:
    if not value.strip() or len(value) > MAX_TITLE_LENGTH:
        raise GeneratedArtifactValidationError("invalid generated artifact title")
    if any(ord(char) < 32 and char not in "\t" for char in value):
        raise GeneratedArtifactValidationError("invalid generated artifact title")
    return value.strip()


def _creator_component(value: str) -> None:
    if not COMPONENT_RE.fullmatch(value):
        raise GeneratedArtifactValidationError("invalid creator component")


def _matches_integrity(content: bytes, sha256: str, byte_count: int) -> bool:
    """Return whether stored bytes match their recorded digest and size."""
    return hashlib.sha256(content).hexdigest() == sha256 and len(content) == byte_count


def canonicalize_content(content: bytes | str | object, media_type: str) -> bytes:
    """Validate and canonicalize only the three system-generated types."""

    _media_type(media_type)
    if media_type == "application/json":

        def reject_constant(value: str) -> object:
            raise GeneratedArtifactValidationError(f"invalid JSON constant: {value}")

        def reject_duplicate_pairs(pairs: list[tuple[str, object]]) -> dict[str, object]:
            result: dict[str, object] = {}
            for key, value in pairs:
                if key in result:
                    raise GeneratedArtifactValidationError("duplicate JSON object key")
                result[key] = value
            return result

        if isinstance(content, bytes):
            try:
                value = json.loads(
                    content.decode("utf-8"),
                    parse_constant=reject_constant,
                    object_pairs_hook=reject_duplicate_pairs,
                )
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise GeneratedArtifactValidationError("invalid UTF-8 JSON") from exc
        elif isinstance(content, str):
            try:
                value = json.loads(
                    content,
                    parse_constant=reject_constant,
                    object_pairs_hook=reject_duplicate_pairs,
                )
            except json.JSONDecodeError as exc:
                raise GeneratedArtifactValidationError("invalid JSON") from exc
        else:
            value = content
        try:
            result = json.dumps(
                value,
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
                allow_nan=False,
            )
        except (TypeError, ValueError, UnicodeEncodeError) as exc:
            raise GeneratedArtifactValidationError("JSON is not canonicalizable") from exc
        try:
            encoded = result.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise GeneratedArtifactValidationError("JSON is not valid UTF-8") from exc
    else:
        if not isinstance(content, (bytes, str)):
            raise GeneratedArtifactValidationError("text content is required")
        if isinstance(content, bytes):
            try:
                encoded = content.decode("utf-8").encode("utf-8")
            except UnicodeDecodeError as exc:
                raise GeneratedArtifactValidationError("text must be UTF-8") from exc
        else:
            try:
                encoded = content.encode("utf-8")
            except UnicodeEncodeError as exc:
                raise GeneratedArtifactValidationError("text must be UTF-8") from exc
    if not encoded or len(encoded) > MAX_ARTIFACT_BYTES:
        raise GeneratedArtifactValidationError("artifact size exceeds the bounded limit")
    return encoded


def sanitize_preview(content: bytes, media_type: str) -> tuple[str, bool]:
    encoded = canonicalize_content(content, media_type)
    text = encoded.decode("utf-8")
    if media_type == "application/json":
        # Canonical JSON is already inert; avoid making a structured viewer
        # executable by returning bounded text only.
        safe = text
    elif media_type == "text/markdown; charset=utf-8":
        for _ in range(3):
            decoded = html.unescape(text)
            if decoded == text:
                break
            text = decoded
        safe = re.sub(r"(?is)<!--.*?-->", "", text)
        safe = re.sub(r"(?im)^\s{0,3}\[[^\]]+\]:\s*\S+.*$", "", safe)
        for _ in range(8):
            updated = re.sub(r"!\[([^\]]*)\]\s*(?:\([^)]*\)|\[[^]]*\])", r"\1", safe)
            updated = re.sub(r"\[([^\]]+)\]\s*(?:\([^)]*\)|\[[^]]*\])", r"\1", updated)
            if updated == safe:
                break
            safe = updated
        safe = re.sub(r"<\s*(?:https?|data|file|javascript):[^>]*>", "", safe, flags=re.IGNORECASE)
        safe = re.sub(r"<[^>]*>", "", safe)
        safe = re.sub(r"(?i)(?:javascript|data|file|https?):\s*[^\s)<>]+", "", safe)
        safe = html.escape(safe, quote=False)
    else:
        safe = text.replace("\x00", "")
    truncated = len(safe) > MAX_PREVIEW_CHARS
    return safe[:MAX_PREVIEW_CHARS], truncated


def safe_filename(title: str | None, media_type: str, revision: int) -> str:
    suffix = (
        ".md"
        if media_type.startswith("text/markdown")
        else ".txt"
        if media_type.startswith("text/")
        else ".json"
    )
    tail = f"-r{revision}{suffix}"
    stem = re.sub(r"[^A-Za-z0-9._ -]+", "", title or "").strip(" .")
    if stem.lower().endswith(suffix):
        stem = stem[: -len(suffix)]
    stem = stem[: max(MAX_FILENAME_LENGTH - len(tail), 1)].strip(" .") or "artifact"
    return f"{stem}{tail}"
