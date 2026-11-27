# ruff: noqa: B008
"""Thin owner-authenticated transport for document collections."""

from __future__ import annotations

from collections.abc import Awaitable
from typing import cast
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, field_validator

from aura_core.domains.knowledge.documents.collection_service import (
    MAX_COLLECTION_NAME_CHARS,
    MAX_MEMBERSHIP_BATCH,
    DocumentCollection,
    DocumentCollectionLimitReached,
    DocumentCollectionNameConflict,
    DocumentCollectionNotFound,
    DocumentCollectionService,
)
from aura_core.domains.knowledge.documents.ports import DocumentRepositoryUnavailable
from aura_core.domains.knowledge.documents.public import (
    DocumentNotFound,
    DocumentValidationError,
)
from aura_core.entrypoints.api.routes.dependencies import require_csrf, require_session
from aura_core.entrypoints.api.state import AppState
from aura_core.platform.auth import Session
from aura_core.runtime.models.ports import ProviderTraceContext

router = APIRouter(prefix="/api/v1/document-collections", tags=["Documents"])


class CreateDocumentCollectionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=MAX_COLLECTION_NAME_CHARS)


class RenameDocumentCollectionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=MAX_COLLECTION_NAME_CHARS)


class DocumentCollectionMembershipRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    document_ids: list[UUID] = Field(
        alias="documentIds", min_length=1, max_length=MAX_MEMBERSHIP_BATCH
    )

    @field_validator("document_ids")
    @classmethod
    def _unique(cls, value: list[UUID]) -> list[UUID]:
        if len(set(value)) != len(value):
            raise ValueError("document ids must be unique")
        return value


def collection_service(request: Request) -> DocumentCollectionService:
    """Return the collection use cases composed with the app's document service."""

    return cast(AppState, request.app.state.aura).document_collections


def collection_payload(item: DocumentCollection) -> dict[str, object]:
    return {
        "id": str(item.id),
        "name": item.name,
        "documentCount": item.document_count,
        "readyDocumentCount": item.ready_document_count,
        "createdAt": item.created_at.isoformat(),
        "updatedAt": item.updated_at.isoformat(),
    }


def _owner(session: Session) -> tuple[str, str]:
    return session.principal.issuer, session.principal.subject


def _context() -> ProviderTraceContext:
    return ProviderTraceContext(trace_id=uuid4().hex, span_id=uuid4().hex[:16])


async def translate_collection_errors[T](call: Awaitable[T]) -> T:
    """Map collection use-case errors onto the HTTP contract."""

    try:
        return await call
    except DocumentCollectionNotFound as exc:
        raise HTTPException(status_code=404, detail="collection not found") from exc
    except DocumentNotFound as exc:
        raise HTTPException(status_code=404, detail="document not found") from exc
    except DocumentCollectionNameConflict as exc:
        raise HTTPException(status_code=409, detail="collection name already used") from exc
    except DocumentCollectionLimitReached as exc:
        raise HTTPException(status_code=409, detail="collection limit reached") from exc
    except DocumentValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except DocumentRepositoryUnavailable as exc:
        raise HTTPException(status_code=503, detail="document repository unavailable") from exc


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


@router.get("")
async def list_document_collections(
    response: Response,
    session: Session = Depends(require_session),
    service: DocumentCollectionService = Depends(collection_service),
) -> dict[str, object]:
    _no_store(response)
    items = await translate_collection_errors(service.list(*_owner(session), context=_context()))
    return {"items": [collection_payload(item) for item in items]}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_document_collection(
    body: CreateDocumentCollectionRequest,
    response: Response,
    session: Session = Depends(require_csrf),
    service: DocumentCollectionService = Depends(collection_service),
) -> dict[str, object]:
    _no_store(response)
    created = await translate_collection_errors(
        service.create(*_owner(session), body.name, context=_context())
    )
    return collection_payload(created)


@router.patch("/{collection_id}")
async def rename_document_collection(
    collection_id: UUID,
    body: RenameDocumentCollectionRequest,
    response: Response,
    session: Session = Depends(require_csrf),
    service: DocumentCollectionService = Depends(collection_service),
) -> dict[str, object]:
    _no_store(response)
    renamed = await translate_collection_errors(
        service.rename(*_owner(session), collection_id, body.name, context=_context())
    )
    return collection_payload(renamed)


@router.delete("/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document_collection(
    collection_id: UUID,
    session: Session = Depends(require_csrf),
    service: DocumentCollectionService = Depends(collection_service),
) -> Response:
    await translate_collection_errors(
        service.delete(*_owner(session), collection_id, context=_context())
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT, headers={"Cache-Control": "no-store"})


@router.post("/{collection_id}/documents")
async def add_document_collection_members(
    collection_id: UUID,
    body: DocumentCollectionMembershipRequest,
    response: Response,
    session: Session = Depends(require_csrf),
    service: DocumentCollectionService = Depends(collection_service),
) -> dict[str, object]:
    _no_store(response)
    updated = await translate_collection_errors(
        service.add_documents(
            *_owner(session), collection_id, body.document_ids, context=_context()
        )
    )
    return collection_payload(updated)


@router.delete("/{collection_id}/documents/{document_id}")
async def remove_document_collection_member(
    collection_id: UUID,
    document_id: UUID,
    response: Response,
    session: Session = Depends(require_csrf),
    service: DocumentCollectionService = Depends(collection_service),
) -> dict[str, object]:
    _no_store(response)
    updated = await translate_collection_errors(
        service.remove_document(*_owner(session), collection_id, document_id, context=_context())
    )
    return collection_payload(updated)
