# syntax=docker/dockerfile:1.7.1@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# One authorized search deployable: stock SearXNG is loopback-only and the
# signed Aura adapter is its sole Core-facing listener.
# The tag is the release the earlier `latest@sha256:fc29...` pin resolved to (its
# org.opencontainers.image.version label); the digest is that release's
# multi-platform index, whose linux/amd64 entry is the same fc29... manifest.
# Base image refs mirror deploy/images.env and are overridable as build args.
ARG SEARXNG_IMAGE=searxng/searxng:2026.10.28-c360868e5@sha256:268a4b460136dcefc8f2e896b6098ba3f770c8218dbbddcb86811b06b06816f1

FROM ${SEARXNG_IMAGE}

USER root
COPY deploy/research/browser-provider-requirements.txt /tmp/provider-requirements.txt
RUN /usr/local/searxng/.venv/bin/pip install --no-cache-dir --disable-pip-version-check --require-hashes \
       -r /tmp/provider-requirements.txt \
    && rm -f /tmp/provider-requirements.txt \
    && rm -rf /root/.cache

COPY deploy/research/searxng_adapter.py /usr/local/searxng/searxng_adapter.py
COPY deploy/research/searxng_entrypoint.sh /usr/local/searxng/searxng_entrypoint.sh
RUN chmod 0555 /usr/local/searxng/searxng_entrypoint.sh

USER 977:977
EXPOSE 8080
ENTRYPOINT ["/usr/local/searxng/searxng_entrypoint.sh"]
