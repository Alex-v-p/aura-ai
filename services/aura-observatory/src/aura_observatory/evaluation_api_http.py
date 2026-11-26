# ruff: noqa: E501

"""HTTP response and bounded multipart helpers for the evaluation routes."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

import json
import re
from collections.abc import AsyncIterator, Mapping
from typing import cast

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from aura_observatory.evaluation_api_validation import _UPLOAD_MAX_BYTES


async def _multipart_upload(request: Request) -> tuple[dict[str, object], AsyncIterator[bytes]]:
    """Parse multipart headers/metadata eagerly and stream content incrementally."""

    content_type = request.headers.get("content-type", "")
    match = re.fullmatch(r"multipart/form-data;\s*boundary=(?:\"([^\"]+)\"|([^;]+))", content_type, re.IGNORECASE)
    if match is None:
        raise HTTPException(status_code=415, detail="unsupported multipart request")
    boundary = (match.group(1) or match.group(2) or "").encode("ascii", "strict")
    if not 1 <= len(boundary) <= 70:
        raise HTTPException(status_code=415, detail="unsupported multipart request")
    length_header = request.headers.get("content-length")
    if length_header is not None:
        try:
            if int(length_header) > _UPLOAD_MAX_BYTES + 262_144:
                raise HTTPException(status_code=413, detail="request too large")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
    marker = b"--" + boundary
    delimiter = b"\r\n" + marker
    source = request.stream().__aiter__()
    buffer = bytearray()
    received = 0

    async def fill() -> None:
        nonlocal received
        try:
            chunk = await source.__anext__()
        except StopAsyncIteration as exc:
            raise HTTPException(status_code=415, detail="unsupported multipart request") from exc
        if not isinstance(chunk, bytes):
            raise HTTPException(status_code=415, detail="unsupported multipart request")
        received += len(chunk)
        if received > _UPLOAD_MAX_BYTES + 262_144:
            raise HTTPException(status_code=413, detail="request too large")
        buffer.extend(chunk)

    async def consume(delim: bytes, limit: int) -> bytes:
        while True:
            index = buffer.find(delim)
            if index >= 0:
                value = bytes(buffer[:index])
                del buffer[: index + len(delim)]
                return value
            if len(buffer) > limit + len(delim):
                raise HTTPException(status_code=413, detail="request too large")
            await fill()

    async def exact(count: int) -> bytes:
        while len(buffer) < count:
            await fill()
        value = bytes(buffer[:count])
        del buffer[:count]
        return value

    initial = await consume(marker + b"\r\n", 8192)
    if initial:
        raise HTTPException(status_code=415, detail="unsupported multipart request")

    async def part_headers() -> dict[str, str]:
        raw_headers = await consume(b"\r\n\r\n", 8192)
        headers: dict[str, str] = {}
        for line in raw_headers.split(b"\r\n"):
            name, colon, header_value = line.partition(b":")
            if not colon:
                raise HTTPException(status_code=415, detail="unsupported multipart request")
            try:
                header_name = name.decode("ascii").strip().casefold()
                header_text = header_value.decode("ascii").strip()
            except UnicodeDecodeError as exc:
                raise HTTPException(status_code=415, detail="unsupported multipart request") from exc
            if not header_name or header_name in headers:
                raise HTTPException(status_code=415, detail="unsupported multipart request")
            headers[header_name] = header_text
        return headers

    metadata_headers = await part_headers()
    metadata_disposition = metadata_headers.get("content-disposition", "")
    if not re.fullmatch(r'form-data;\s*name="metadata"', metadata_disposition, re.IGNORECASE):
        raise HTTPException(status_code=415, detail="unsupported multipart request")
    if metadata_headers.get("content-type") not in {None, "application/json"}:
        raise HTTPException(status_code=415, detail="unsupported multipart request")
    metadata_bytes = await consume(delimiter, 262_144)
    if await exact(2) != b"\r\n":
        raise HTTPException(status_code=415, detail="unsupported multipart request")

    content_headers = await part_headers()
    content_disposition = content_headers.get("content-disposition", "")
    if not re.fullmatch(
        r'form-data;\s*name="content"(?:\s*;\s*filename="[^"\r\n]{0,255}")?',
        content_disposition,
        re.IGNORECASE,
    ):
        raise HTTPException(status_code=415, detail="unsupported multipart request")
    content_media_type = content_headers.get("content-type")
    if content_media_type not in {"application/json", "text/plain", "text/markdown"}:
        raise HTTPException(status_code=415, detail="unsupported multipart request")
    try:
        metadata_value = json.loads(metadata_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=422, detail="invalid request") from exc
    if not isinstance(metadata_value, Mapping):
        raise HTTPException(status_code=422, detail="invalid request")
    declared_media_type = metadata_value.get("mediaType")
    if not isinstance(declared_media_type, str) or content_media_type != declared_media_type:
        raise HTTPException(status_code=415, detail="unsupported media")

    async def content_stream() -> AsyncIterator[bytes]:
        nonlocal received
        pending = bytearray(buffer)
        buffer.clear()
        content_count = 0
        while True:
            index = pending.find(delimiter)
            if index >= 0 and len(pending) >= index + len(delimiter) + 2:
                suffix_start = index + len(delimiter)
                suffix = bytes(pending[suffix_start : suffix_start + 2])
                if suffix not in {b"--", b"\r\n"}:
                    del pending[: index + 1]
                    continue
                content = bytes(pending[:index])
                if content:
                    content_count += len(content)
                    if content_count > _UPLOAD_MAX_BYTES:
                        raise HTTPException(status_code=413, detail="request too large")
                    yield content
                del pending[: suffix_start + 2]
                if suffix == b"\r\n" or pending.strip(b"\r\n"):
                    raise HTTPException(status_code=415, detail="unsupported multipart request")
                return
            keep = len(delimiter) + 2
            if len(pending) > keep:
                content = bytes(pending[:-keep])
                del pending[:-keep]
                content_count += len(content)
                if content_count > _UPLOAD_MAX_BYTES:
                    raise HTTPException(status_code=413, detail="request too large")
                yield content
            try:
                chunk = await source.__anext__()
            except StopAsyncIteration as exc:
                raise HTTPException(status_code=415, detail="unsupported multipart request") from exc
            if not isinstance(chunk, bytes):
                raise HTTPException(status_code=415, detail="unsupported multipart request")
            received += len(chunk)
            if received > _UPLOAD_MAX_BYTES + 262_144:
                raise HTTPException(status_code=413, detail="request too large")
            pending.extend(chunk)

    return dict(cast(Mapping[str, object], metadata_value)), content_stream()


def _no_store(value: object, status_code: int = 200) -> JSONResponse:
    return JSONResponse(value, status_code=status_code, headers={"Cache-Control": "no-store"})
