# Backend services rules

- Each service under `services/` is its own deployable with its own data, migrations and tests. No imports between services; they talk through `contracts/` (HTTP, events, evidence) only.
- **Aura Core** (`aura-core`): runtime engines coordinate; domain modules own business rules, writes and migrations behind `public.py`; platform services are generic mechanisms; providers implement inward ports and are chosen only in `bootstrap/`; entrypoints stay thin. Register new modules and public surfaces in `tooling/architecture/modules.yaml`.
- **Aura Observatory** (`aura-observatory`): owns monitoring, evaluation, datasets, scoring and incidents. It never imports `aura_core`, never reads Core tables, and only consumes Core through versioned contracts.
- **Research fetchers** are isolated provider boundaries: hostile content, no Core database access, no credentials beyond their own.
- Checks: `uv run ruff check <files>`, `uv run ruff format <files>`, `uv run pytest <the tests next to the change>`; `uv run python tooling/architecture/validate-import-boundaries.py` and `validate-service-isolation.py` when imports or dependencies change; `validate-observability.py` when an observable component changes.
- Observable components declare their manifest (component, metrics, evaluators, capture policy); production content never goes to OTLP, SSE or ClickHouse.
