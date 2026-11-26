# shellcheck shell=sh
# Shared Garage key/bucket bootstrap used by every *-garage-bootstrap service
# in compose.yaml. garage-bootstrap.sh sources this file and calls
# garage_bootstrap_main; deploy tests source it the same way with a fake
# garage_cli so the exact production logic is exercised.
#
# Every failure is fail closed: exit 64 for an undigested Garage image, exit 1
# when the Core node identity is unavailable, and exit 78 (EX_CONFIG) for any
# identity, bucket, grant or verification problem. Garage CLI output is never
# printed because key import and grant commands echo credential material.
#
# Parameters (environment, set per service in compose.yaml):
#   AURA_GARAGE_IMAGE                  must be digest-qualified (@sha256:)
#   GARAGE_BOOTSTRAP_LABEL             diagnostic prefix, e.g. "Observatory API Garage"
#   GARAGE_BOOTSTRAP_ACCESS_KEY_FILE   file holding the Garage access key id
#   GARAGE_BOOTSTRAP_SECRET_KEY_FILE   file holding the Garage secret key
#   GARAGE_BOOTSTRAP_BUCKET_VAR        name of the variable holding the target bucket
#   GARAGE_BOOTSTRAP_GRANT             read-write | write-only | read-only
#   GARAGE_BOOTSTRAP_BUCKET_MODE       create (idempotent) | existing (must already exist)
#   GARAGE_BOOTSTRAP_LAYOUT            assign (Core only: single-node layout) | none
#   GARAGE_BOOTSTRAP_DISTINCT_BUCKET_VARS
#                                      optional space-separated variable names whose
#                                      buckets must be set, differ from the target and
#                                      never be granted to this key
#   GARAGE_BOOTSTRAP_REQUIRED_BUCKET   optional exact name the target bucket must have

garage_config=/run/garage-config/garage.toml

garage_cli() {
  /garage --config "${garage_config}" "$@"
}

garage_fail() {
  printf '%s\n' "$1" >&2
  exit "${2:-78}"
}

# Read a variable by name; the name is validated before it is expanded.
garage_variable() {
  case "$1" in
    '' | *[!A-Z0-9_]*) garage_fail 'Garage bootstrap received an invalid variable name' ;;
  esac
  eval "printf '%s' \"\${$1-}\""
}

# Print one bucket per grant row of `garage key info`. A row that does not
# carry a 16-hex-digit bucket id prints __AURA_GRANT_PARSE_ERROR__ so callers
# fail closed instead of silently ending the table.
extract_authorized_buckets() { printf '%s\n' "${1}" | awk -v expected="${2}" '
  function emit_row(line, count, fields, alias) {
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", line);
    count = split(line, fields, /[[:space:]]+/);
    if (count < 2 || fields[2] !~ /^[[:xdigit:]]+$/ || length(fields[2]) != 16) {
      print "__AURA_GRANT_PARSE_ERROR__";
      return;
    }
    alias = "";
    if (count >= 3 && fields[3] != "-" && fields[3] != "—") alias = fields[3];
    else if (count >= 4 && fields[4] != "-" && fields[4] != "—") alias = fields[4];
    if (alias == expected && expected != "") print expected;
    else if (alias != "") print alias;
    else print fields[2];
  }
  /^[[:space:]]*==== BUCKETS FOR THIS KEY ====[[:space:]]*$/ { table = 1; next }
  table && /^[[:space:]]*Permissions[[:space:]]+ID[[:space:]]+Global aliases[[:space:]]+Local aliases[[:space:]]*$/ { next }
  table && /^[[:space:]]*$/ { table = 0; next }
  table && NF { emit_row($0); next }
'; }

# Print the compact permission flags (R, W, RW, ...) of the row naming the key
# in `garage bucket info`; exit non-zero when no row names it.
extract_permission_flags() { printf '%s\n' "${1}" | awk -v key="${2}" '
  index($0, key) && NF > 0 { print $1; found = 1; exit }
  END { if (!found) exit 1 }
'; }

# Fail closed unless the key is granted nothing but the target bucket (and, with
# "exact", exactly one grant row for it).
garage_verify_key_grants() {
  existing_buckets="$(extract_authorized_buckets "${key_info}" "${target_bucket}")"
  if printf '%s\n' "${existing_buckets}" | grep -Fqx -- '__AURA_GRANT_PARSE_ERROR__'; then
    garage_fail "${label} grant table could not be parsed safely"
  fi
  unexpected_buckets="$(printf '%s\n' "${existing_buckets}" | grep -Fvx -- "${target_bucket}" | grep -v '^$' || true)"
  for distinct_var in ${distinct_vars}; do
    distinct_bucket="$(garage_variable "${distinct_var}")"
    if printf '%s\n' "${existing_buckets}" | grep -Fqx -- "${distinct_bucket}"; then
      unexpected_buckets="${unexpected_buckets}${distinct_bucket}"
    fi
  done
  if [ "$1" = exact ]; then
    target_bucket_count="$(printf '%s\n' "${existing_buckets}" | grep -Fxc -- "${target_bucket}" || true)"
    if [ -n "${unexpected_buckets}" ] || [ "${target_bucket_count}" -ne 1 ]; then
      garage_fail "${label} key grant verification failed closed"
    fi
  elif [ -n "${unexpected_buckets}" ]; then
    garage_fail "${label} key has an unexpected preexisting bucket grant"
  fi
}

garage_bootstrap_main() {
  case "${AURA_GARAGE_IMAGE:-}" in
    *@sha256:*) ;;
    *) garage_fail 'AURA_GARAGE_IMAGE must use a sha256 digest' 64 ;;
  esac

  label="${GARAGE_BOOTSTRAP_LABEL:-}"
  distinct_vars="${GARAGE_BOOTSTRAP_DISTINCT_BUCKET_VARS:-}"
  if [ -z "${label}" ]; then garage_fail 'Garage bootstrap label is required'; fi
  case "${GARAGE_BOOTSTRAP_GRANT:-}" in
    read-write) allow_flags='--read --write'; deny_flags='--owner'; expected_flags=RW; grant_name='read/write' ;;
    write-only) allow_flags='--write'; deny_flags='--read --owner'; expected_flags=W; grant_name='write' ;;
    read-only) allow_flags='--read'; deny_flags='--write --owner'; expected_flags=R; grant_name='read' ;;
    *) garage_fail "${label} grant mode must be read-write, write-only or read-only" ;;
  esac
  case "${GARAGE_BOOTSTRAP_BUCKET_MODE:-}" in
    create | existing) ;;
    *) garage_fail "${label} bucket mode must be create or existing" ;;
  esac
  case "${GARAGE_BOOTSTRAP_LAYOUT:-none}" in
    assign | none) ;;
    *) garage_fail "${label} layout mode must be assign or none" ;;
  esac

  access_key="$(cat "${GARAGE_BOOTSTRAP_ACCESS_KEY_FILE:-}" 2>/dev/null || true)"
  secret_key="$(cat "${GARAGE_BOOTSTRAP_SECRET_KEY_FILE:-}" 2>/dev/null || true)"
  if [ -z "${access_key}" ] || [ -z "${secret_key}" ]; then
    garage_fail "${label} identity is incomplete"
  fi

  target_bucket="$(garage_variable "${GARAGE_BOOTSTRAP_BUCKET_VAR:-}")"
  if [ -z "${target_bucket}" ]; then garage_fail "${label} bucket is required"; fi
  if [ -n "${GARAGE_BOOTSTRAP_REQUIRED_BUCKET:-}" ] && [ "${target_bucket}" != "${GARAGE_BOOTSTRAP_REQUIRED_BUCKET}" ]; then
    garage_fail "${label} bucket must be exactly ${GARAGE_BOOTSTRAP_REQUIRED_BUCKET}"
  fi
  for distinct_var in ${distinct_vars}; do
    distinct_bucket="$(garage_variable "${distinct_var}")"
    if [ -z "${distinct_bucket}" ] || [ "${distinct_bucket}" = "${target_bucket}" ]; then
      garage_fail "${label} bucket must be configured and distinct from ${distinct_var}"
    fi
  done

  until garage_cli status >/dev/null 2>&1; do sleep 2; done

  if [ "${GARAGE_BOOTSTRAP_LAYOUT:-none}" = assign ]; then
    node_id="$(garage_cli node id 2>/dev/null | cut -d@ -f1)"
    if [ -z "${node_id}" ]; then garage_fail 'Garage node identity unavailable' 1; fi
    if ! garage_cli layout show | grep -Fq "${node_id}"; then garage_cli layout assign "${node_id}" -z dc1 -c 1GB; fi
    if ! garage_cli layout show | grep -Eq 'Current cluster layout version: [1-9][0-9]*'; then garage_cli layout apply --version 1; fi
  fi

  # An existing key is reused; a missing one is imported. Either way the key
  # must be inspectable and hold no grant outside the target bucket.
  if ! key_info="$(garage_cli key info "${access_key}" 2>/dev/null)"; then
    if ! garage_cli key import --yes "${access_key}" "${secret_key}" >/dev/null 2>&1; then
      garage_fail "${label} key import failed closed"
    fi
    key_info="$(garage_cli key info "${access_key}" 2>/dev/null || true)"
  fi
  if [ -z "${key_info}" ]; then garage_fail "${label} key could not be inspected"; fi
  garage_verify_key_grants preexisting

  if ! garage_cli bucket info "${target_bucket}" >/dev/null 2>&1; then
    if [ "${GARAGE_BOOTSTRAP_BUCKET_MODE}" != create ]; then
      garage_fail "${label} bucket is unavailable; its owning bootstrap must create it first"
    fi
    if ! garage_cli bucket create "${target_bucket}" >/dev/null 2>&1; then
      garage_fail "${label} bucket create failed closed"
    fi
  fi

  # Garage v2.1 needs the allow grant to associate the key with the bucket
  # before the remaining permissions can be denied. Every deny must succeed.
  # shellcheck disable=SC2086 # the flag lists are fixed literals chosen above
  if ! garage_cli bucket allow ${allow_flags} --key "${access_key}" "${target_bucket}" >/dev/null 2>&1; then
    garage_fail "${label} ${grant_name} grant failed closed"
  fi
  for deny_flag in ${deny_flags}; do
    if ! garage_cli bucket deny "${deny_flag}" --key "${access_key}" "${target_bucket}" >/dev/null 2>&1; then
      garage_fail "${label} ${deny_flag#--} deny failed closed"
    fi
  done

  # Compact Garage flags are authoritative: the key must hold exactly the
  # expected permissions (no owner flag, no extra read or write).
  bucket_info="$(garage_cli bucket info "${target_bucket}" 2>/dev/null || true)"
  permission_flags="$(extract_permission_flags "${bucket_info}" "${access_key}" || true)"
  if [ "${permission_flags}" != "${expected_flags}" ]; then
    garage_fail "${label} permission verification failed closed (expected ${expected_flags})"
  fi

  key_info="$(garage_cli key info "${access_key}" 2>/dev/null || true)"
  if [ -z "${key_info}" ]; then garage_fail "${label} key could not be verified after grant"; fi
  garage_verify_key_grants exact

  unset access_key secret_key key_info bucket_info existing_buckets unexpected_buckets permission_flags target_bucket_count
}
