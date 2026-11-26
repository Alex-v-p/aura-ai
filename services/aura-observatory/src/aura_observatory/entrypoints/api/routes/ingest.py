"""Internal service-credential telemetry ingest routes (native and OTLP JSON)."""

from __future__ import annotations

import json
import logging
import zlib

from fastapi import Header, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse

from aura_observatory.entrypoints.api import context
from aura_observatory.entrypoints.api.routing import RouteTable
from aura_observatory.entrypoints.api.validation import _credential_from_headers
from aura_observatory.ingest import IngestPayloadError, InvalidCredential, TelemetryIngestService
from aura_observatory.otlp import OtlpPayloadError, metrics_to_observations, traces_to_observations
from aura_observatory.settings import Settings

_LOGGER = logging.getLogger(context.LOGGER_NAME)

router = RouteTable()


@router.post("/internal/v1/telemetry/observations", status_code=status.HTTP_202_ACCEPTED)
async def ingest_observations(
    request: Request,
    response: Response,
    authorization: str | None = Header(default=None),
    x_observatory_service_credential: str | None = Header(default=None),
) -> JSONResponse:
    del response
    service = _ingest_service(request)
    resolved = context.settings(request)
    presented = _credential_from_headers(authorization, x_observatory_service_credential)
    try:
        service.authenticate(presented)
    except InvalidCredential as exc:
        raise HTTPException(status_code=401, detail="invalid service credential") from exc
    try:
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > resolved.ingest_max_payload_bytes:
                await service.record_malformed(credential=presented, reason="payload_too_large")
                raise HTTPException(status_code=413, detail="telemetry payload too large")
            body.extend(chunk)
        payload = json.loads(body)
    except HTTPException:
        raise
    except (UnicodeDecodeError, ValueError) as exc:
        await service.record_malformed(credential=presented, reason="json")
        raise HTTPException(status_code=400, detail="malformed telemetry payload") from exc
    try:
        summary = await service.ingest(payload, credential=presented)
    except InvalidCredential as exc:
        raise HTTPException(status_code=401, detail="invalid service credential") from exc
    except IngestPayloadError as exc:
        raise HTTPException(status_code=400, detail="malformed telemetry payload") from exc
    if summary["storage_failure"]:
        return JSONResponse(
            status_code=503,
            content=summary,
            headers={"Retry-After": "1"},
        )
    return JSONResponse(status_code=202, content=summary)


@router.post("/internal/v1/telemetry/v1/metrics", status_code=status.HTTP_202_ACCEPTED)
@router.post("/internal/v1/telemetry/metrics", status_code=status.HTTP_202_ACCEPTED)
async def ingest_otlp_metrics(
    request: Request,
    authorization: str | None = Header(default=None),
) -> JSONResponse:
    return await _ingest_otlp_signal(
        request, authorization, "metrics", _ingest_service(request), context.settings(request)
    )


@router.post("/internal/v1/telemetry/v1/traces", status_code=status.HTTP_202_ACCEPTED)
@router.post("/internal/v1/telemetry/traces", status_code=status.HTTP_202_ACCEPTED)
async def ingest_otlp_traces(
    request: Request,
    authorization: str | None = Header(default=None),
) -> JSONResponse:
    return await _ingest_otlp_signal(
        request, authorization, "traces", _ingest_service(request), context.settings(request)
    )


def _ingest_service(request: Request) -> TelemetryIngestService:
    return request.app.state.ingest


async def _ingest_otlp_signal(
    request: Request,
    authorization: str | None,
    signal: str,
    service: TelemetryIngestService,
    settings: Settings,
) -> JSONResponse:
    presented = _credential_from_headers(authorization, None)
    try:
        service.authenticate(presented)
    except InvalidCredential as exc:
        raise HTTPException(status_code=401, detail="invalid service credential") from exc
    try:
        body = await _read_otlp_body(request, settings)
        payload: object = json.loads(body)
        records = (
            metrics_to_observations(payload)
            if signal == "metrics"
            else traces_to_observations(payload)
        )
        summary = await service.ingest({"observations": records}, credential=presented)
    except HTTPException as exc:
        if exc.status_code == 413:
            await service.record_malformed(credential=presented, reason="payload_too_large")
        raise
    except (UnicodeDecodeError, ValueError, OtlpPayloadError) as exc:
        await service.record_malformed(credential=presented, reason=_otlp_rejection_class(exc))
        _LOGGER.warning("OTLP %s rejected class=%s", signal, _otlp_rejection_class(exc))
        raise HTTPException(status_code=400, detail="malformed OTLP telemetry payload") from exc
    if summary["storage_failure"]:
        return JSONResponse(status_code=503, content=summary, headers={"Retry-After": "1"})
    return JSONResponse(status_code=202, content=summary)


def _content_encoding(value: str | None) -> str | None:
    """Accept only one identity or gzip content encoding at the ingest edge."""

    if value is None or not value.strip():
        return None
    encodings = [item.strip().casefold() for item in value.split(",")]
    if len(encodings) != 1 or encodings[0] not in {"identity", "gzip"}:
        raise ValueError("unsupported content encoding")
    return None if encodings[0] == "identity" else "gzip"


async def _read_otlp_body(request: Request, settings: Settings) -> bytes:
    """Read identity/gzip OTLP JSON with independent compressed/decompressed caps."""

    encoding = _content_encoding(request.headers.get("content-encoding"))
    compressed_size = 0
    body = bytearray()
    if encoding is None:
        async for chunk in request.stream():
            compressed_size += len(chunk)
            if compressed_size > settings.ingest_max_payload_bytes:
                raise HTTPException(status_code=413, detail="telemetry payload too large")
            body.extend(chunk)
        return bytes(body)

    decompressor = zlib.decompressobj(wbits=16 + zlib.MAX_WBITS)
    async for chunk in request.stream():
        if not chunk:
            continue
        compressed_size += len(chunk)
        if compressed_size > settings.ingest_max_payload_bytes:
            raise HTTPException(status_code=413, detail="telemetry payload too large")
        if decompressor.eof:
            raise ValueError("trailing gzip data")
        remaining = settings.ingest_max_payload_bytes - len(body)
        try:
            decoded = decompressor.decompress(chunk, remaining + 1)
        except zlib.error as exc:
            raise ValueError("malformed gzip payload") from exc
        if len(body) + len(decoded) > settings.ingest_max_payload_bytes:
            raise HTTPException(status_code=413, detail="telemetry payload too large")
        body.extend(decoded)
        if decompressor.unused_data or decompressor.unconsumed_tail:
            raise ValueError("trailing or oversized gzip data")
    if not decompressor.eof:
        raise ValueError("truncated gzip payload")
    flushed = decompressor.flush()
    if len(body) + len(flushed) > settings.ingest_max_payload_bytes:
        raise HTTPException(status_code=413, detail="telemetry payload too large")
    body.extend(flushed)
    return bytes(body)


def _otlp_rejection_class(exc: BaseException) -> str:
    """Classify OTLP failures without putting submitted values in logs."""

    if isinstance(exc, UnicodeDecodeError):
        return "encoding"
    if isinstance(exc, json.JSONDecodeError):
        return "json"
    if isinstance(exc, OtlpPayloadError):
        # The exception text is inspected only in memory.  Emit a finite class,
        # never the submitted field name, value, payload, or exception text.
        message = str(exc).casefold()
        if "contains unsupported fields" in message:
            return "unsupported_fields"
        if "dropped" in message and "must be zero" in message:
            return "dropped_nonzero"
        if "status code is unsupported" in message:
            return "status_code"
        if "status message is not accepted" in message:
            return "status_message"
        if message.endswith("must be an object"):
            return "shape_object"
        if message.endswith("must be an array"):
            return "shape_array"
        if message.endswith("must be a non-empty string"):
            static_string_shapes = {
                "traceid must be a non-empty string": "shape_trace_id",
                "spanid must be a non-empty string": "shape_span_id",
                "parentspanid must be a non-empty string": "shape_parent_span_id",
                "link traceid must be a non-empty string": "shape_link_trace_id",
                "link spanid must be a non-empty string": "shape_link_span_id",
                "attribute key must be a non-empty string": "shape_attribute_key",
            }
            return static_string_shapes.get(message, "shape_attribute_value")
        if "scope" in message:
            return "scope"
        if "link" in message:
            return "link"
        if "event" in message:
            return "event"
        if "attribute" in message:
            return "attribute"
        if any(marker in message for marker in ("must", "required", "array", "object")):
            return "shape"
        return "contract_value"
    return "malformed"
