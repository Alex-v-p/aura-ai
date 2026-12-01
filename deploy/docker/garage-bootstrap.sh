#!/bin/sh
# Entrypoint of the garage-bootstrap image. All logic and its parameters live
# in garage-bootstrap-lib.sh next to this file; each *-garage-bootstrap
# service in compose.yaml only sets the GARAGE_BOOTSTRAP_* environment.
set -eu
. "${0%/*}/garage-bootstrap-lib.sh"
garage_bootstrap_main
