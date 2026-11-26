from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from aura_core.domains.artifacts.generated.public import (
    MAX_FILENAME_LENGTH,
    GeneratedArtifact,
    GeneratedArtifactLifecycle,
    GeneratedArtifactLineage,
    GeneratedArtifactRevision,
    safe_filename,
)


def test_artifact_transport_hides_object_reference() -> None:
    now = datetime.now(UTC)
    artifact_id = uuid4()
    revision = GeneratedArtifactRevision(
        artifact_id,
        1,
        "text/plain; charset=utf-8",
        "a" * 64,
        4,
        "aura.research.coordinator@1",
        None,
        now,
    )
    item = GeneratedArtifact(
        artifact_id,
        "issuer",
        "subject",
        "generated_text",
        "Title",
        GeneratedArtifactLifecycle.ACTIVE,
        1,
        1,
        now,
        now,
        GeneratedArtifactLineage(),
        revision=revision,
    )
    # BUGS-9: the extension must come last (was "Title.txt-r1").
    assert safe_filename(item.title, revision.media_type, revision.revision) == "Title-r1.txt"


@pytest.mark.parametrize(
    ("title", "media_type", "revision", "expected"),
    [
        ("Title", "text/plain; charset=utf-8", 1, "Title-r1.txt"),
        ("Report", "text/markdown; charset=utf-8", 3, "Report-r3.md"),
        ("Data", "application/json", 12, "Data-r12.json"),
        ("Notes.txt", "text/plain", 2, "Notes-r2.txt"),
        ("Summary.MD", "text/markdown", 1, "Summary-r1.md"),
        ("result.json", "application/json", 4, "result-r4.json"),
        ("Bad/<name>?", "text/plain", 1, "Badname-r1.txt"),
        (None, "text/markdown", 1, "artifact-r1.md"),
        ("...", "application/json", 1, "artifact-r1.json"),
        (".txt", "text/plain", 1, "txt-r1.txt"),
    ],
)
def test_safe_filename_places_revision_before_extension(
    title: str | None, media_type: str, revision: int, expected: str
) -> None:
    assert safe_filename(title, media_type, revision) == expected


@pytest.mark.parametrize(
    ("media_type", "suffix"),
    [("text/plain", ".txt"), ("text/markdown", ".md"), ("application/json", ".json")],
)
@pytest.mark.parametrize("revision", [1, 99999])
def test_safe_filename_long_title_fits_limit_without_duplicate_suffix(
    media_type: str, suffix: str, revision: int
) -> None:
    name = safe_filename("x" * 500 + suffix, media_type, revision)
    assert name.endswith(f"-r{revision}{suffix}")
    assert name.count(suffix) == 1
    assert len(name) <= MAX_FILENAME_LENGTH
