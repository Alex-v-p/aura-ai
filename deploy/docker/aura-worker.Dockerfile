# syntax=docker/dockerfile:1.7.1@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# --- shared Aura Core base (begin) ---
# Keep this block byte-identical in aura-api, aura-worker, aura-scheduler and
# aura-evaluation-runner; deploy/tests/test_dockerfiles.py enforces it. Base
# image refs mirror deploy/images.env and are overridable as build args.
ARG PYTHON_IMAGE=python:3.14.7-slim-bookworm@sha256:82bc3c539b8813ada9d68c63b40158fa002f7f33de9bf3312a3dfdc0620dff56
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.8.22@sha256:9874eb7afe5ca16c363fe80b294fe700e460df29a55532bbfea234a0f12eddb1

FROM ${UV_IMAGE} AS uv

FROM ${PYTHON_IMAGE} AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/services/aura-core/src \
    UV_CACHE_DIR=/tmp/uv-cache

COPY --from=uv /uv /uvx /bin/
RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin aura \
    && install -d -o aura -g aura /app
WORKDIR /app

# Dependencies before sources: this layer is rebuilt only when the lock changes.
# The root project is virtual (`[tool.uv] package = false`), so the sync needs
# no source tree. The uv cache lives in a BuildKit cache mount, never the image.
COPY --chown=aura:aura pyproject.toml uv.lock ./
RUN --mount=type=cache,id=aura-uv-cache,target=/root/.cache/uv \
    UV_CACHE_DIR=/root/.cache/uv UV_LINK_MODE=copy uv sync --frozen --no-dev \
    && chown -R aura:aura /app/.venv

COPY --chown=aura:aura services/aura-core/ ./services/aura-core/
# --- shared Aura Core base (end) ---
COPY --chmod=0555 deploy/docker/aura-core-entrypoint.sh /usr/local/bin/aura-core-entrypoint

USER aura

ENTRYPOINT ["/usr/local/bin/aura-core-entrypoint"]

CMD ["uv", "run", "python", "-c", "from aura_core.entrypoints.worker.app import main; main()"]

# The parser sandbox reuses the locked parser dependency set but has a
# dedicated process entrypoint. Compose gives it a separate network and
# applies its read-only, capability, resource, and PID constraints.
FROM runtime AS document-parser

COPY --chmod=0555 deploy/docker/document_parser_service.py /usr/local/bin/document-parser-service.py

ENTRYPOINT ["/usr/local/bin/document-parser-service.py"]
CMD []
