#!/usr/bin/env bash
# Give every PostgreSQL-gated test variable its own empty database in the CI service container
# and export the DSNs to the rest of the job through $GITHUB_ENV.
#
# The DB-gated tests read one variable each (AURA_TEST_DATABASE_URL, AURA_0068_DATABASE_URL,
# AURA_AURA0086_POSTGRES_URL, ...). Fresh-install migration tests need an empty database, so the
# variables do not share one. The names are discovered from the test trees, so a new DB-gated
# test is covered without editing this file; `verify_all.py --fail-on-skip` catches the rest.
#
# Fixture credentials only: the service container is disposable and never holds real data.
set -euo pipefail

: "${PGHOST:=127.0.0.1}"
: "${PGPORT:=5432}"
: "${PGUSER:=aura_fixture}"
: "${PGPASSWORD:=fixture-only}"
export PGHOST PGPORT PGUSER PGPASSWORD

TEST_TREES=(services/*/tests contracts deploy tooling)

# The shared integration database is always provisioned, even if no test names it literally.
mapfile -t names < <(
  {
    grep -rhoE --include='*.py' 'AURA_[A-Z0-9_]*(DATABASE_URL|POSTGRES_URL)' "${TEST_TREES[@]}" || true
    echo AURA_TEST_DATABASE_URL
  } | sort -u
)

out="${GITHUB_ENV:-/dev/stdout}"
for name in "${names[@]}"; do
  db="t_$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')"
  psql -v ON_ERROR_STOP=1 -d postgres -qc "CREATE DATABASE \"$db\"" >/dev/null
  if [[ "$name" == *_POSTGRES_URL ]]; then
    # Observatory tests connect with psycopg directly: plain libpq URL.
    url="postgresql://${PGUSER}:${PGPASSWORD}@${PGHOST}:${PGPORT}/${db}"
  else
    # Core tests go through SQLAlchemy with the psycopg 3 driver.
    url="postgresql+psycopg://${PGUSER}:${PGPASSWORD}@${PGHOST}:${PGPORT}/${db}"
  fi
  printf '%s=%s\n' "$name" "$url" >>"$out"
done

printf 'AURA_TEST_DEPENDENCIES_ISOLATED=1\n' >>"$out"

echo "Provisioned ${#names[@]} test databases."
