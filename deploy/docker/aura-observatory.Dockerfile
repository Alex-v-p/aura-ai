# syntax=docker/dockerfile:1.7.1@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# Same recipe as the shared Aura Core base (see aura-api.Dockerfile), with the
# Observatory's own user, PYTHONPATH and inputs. Observatory never shares an
# image with Core. Base image refs mirror deploy/images.env.
ARG PYTHON_IMAGE=python:3.14.7-slim-bookworm@sha256:82bc3c539b8813ada9d68c63b40158fa002f7f33de9bf3312a3dfdc0620dff56
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.8.22@sha256:9874eb7afe5ca16c363fe80b294fe700e460df29a55532bbfea234a0f12eddb1

FROM ${UV_IMAGE} AS uv

FROM ${PYTHON_IMAGE} AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/services/aura-observatory/src \
    UV_CACHE_DIR=/tmp/uv-cache

COPY --from=uv /uv /uvx /bin/
RUN useradd --create-home --uid 10002 --shell /usr/sbin/nologin observatory \
    && install -d -o observatory -g observatory /app
WORKDIR /app

# Dependencies before sources: this layer is rebuilt only when the lock changes.
# The root project is virtual (`[tool.uv] package = false`), so the sync needs
# no source tree. The uv cache lives in a BuildKit cache mount, never the image.
COPY --chown=observatory:observatory pyproject.toml uv.lock ./
RUN --mount=type=cache,id=aura-uv-cache,target=/root/.cache/uv \
    UV_CACHE_DIR=/root/.cache/uv UV_LINK_MODE=copy uv sync --frozen --no-dev \
    && chown -R observatory:observatory /app/.venv

COPY services/aura-observatory/ ./services/aura-observatory/
# The orchestration validator resolves this closed contract relative to the
# repository root (`/app/contracts/...`). Copy the complete authoritative
# evaluation-v1 directory unchanged so all local `$ref` dependencies travel
# with the transport schema; do not create a service-local/generated fork.
COPY contracts/evaluation/v1/ ./contracts/evaluation/v1/
# Sources stay owned by the runtime user as before; only these small trees are
# re-owned (the venv was re-owned in its own install layer).
RUN chown -R observatory:observatory /app/services /app/contracts

USER observatory
EXPOSE 8000

FROM runtime AS api
CMD ["/app/.venv/bin/uvicorn", "aura_observatory.entrypoints.api.app:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]

FROM runtime AS worker
CMD ["/app/.venv/bin/python", "-m", "aura_observatory.entrypoints.worker"]

FROM runtime AS evaluation-worker
CMD ["/app/.venv/bin/python", "-m", "aura_observatory.entrypoints.evaluation_worker"]

FROM runtime AS evaluation-scheduler
CMD ["/app/.venv/bin/python", "-m", "aura_observatory.entrypoints.evaluation_scheduler"]

FROM runtime AS migrate
CMD ["/app/.venv/bin/python", "-m", "aura_observatory.entrypoints.cli"]
