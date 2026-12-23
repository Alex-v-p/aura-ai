# syntax=docker/dockerfile:1.7.1@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# The official Garage image is intentionally shell-less. This helper keeps
# the reviewed Garage CLI binary while adding only the pinned BusyBox shell
# needed for idempotent bootstrap orchestration. Base refs mirror
# deploy/images.env (AURA_GARAGE_IMAGE, AURA_GARAGE_CONFIG_IMAGE); compose.yaml
# passes the same values as build args.
ARG GARAGE_IMAGE=dxflrs/garage:v2.1.0@sha256:4c9b34c113e61358466e83fd6e7d66e6d18657ede14b776eb78a93ee8da7cf6a
ARG GARAGE_CONFIG_IMAGE=busybox:1.37.0@sha256:bdf57e528e45e4433820e045b29b4597825a1c9e38353532d90a01445013f82e

FROM ${GARAGE_IMAGE} AS garage
FROM ${GARAGE_CONFIG_IMAGE}

COPY --from=garage /garage /garage
# One shared, parameterised bootstrap for every Garage identity; see the
# parameter list at the top of garage-bootstrap-lib.sh.
COPY --chmod=0444 deploy/docker/garage-bootstrap-lib.sh /opt/aura/garage-bootstrap/garage-bootstrap-lib.sh
COPY --chmod=0555 deploy/docker/garage-bootstrap.sh /opt/aura/garage-bootstrap/garage-bootstrap.sh

ENTRYPOINT ["/opt/aura/garage-bootstrap/garage-bootstrap.sh"]
