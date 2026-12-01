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
COPY --chmod=0555 deploy/docker/aura-core-migrate.sh /usr/local/bin/aura-core-migrate

USER aura
EXPOSE 8000

ENTRYPOINT ["/usr/local/bin/aura-core-entrypoint"]

HEALTHCHECK --interval=10s --timeout=3s --retries=10 --start-period=15s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/live', timeout=2)"

CMD ["uv", "run", "uvicorn", "aura_core.entrypoints.api.app:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]

# Test-only provider runtime. It is selected exclusively by the bounded
# deployment E2E Compose fixtures and is not part of the normal Aura stack.
FROM runtime AS e2e-provider

COPY deploy/compose/e2e/fake_provider.py /fixture/fake_provider.py

WORKDIR /fixture
CMD ["/app/.venv/bin/uvicorn", "fake_provider:app", "--host", "0.0.0.0", "--port", "8081", "--no-access-log"]
