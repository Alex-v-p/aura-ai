# Documentation rules

- Preserve source-of-truth precedence: Alex's decisions, accepted ADRs, approved specifications, the architecture handover, versioned contracts, then implementation guidance.
- Keep the architecture handover descriptive. Record material architectural changes in a new accepted ADR (next free number in `docs/adr/`, same format) or an explicit owner decision; never rewrite an accepted ADR.
- Treat the envisioned feature catalogue as a catalogue, not a roadmap, priority list or implementation mandate.
- Keep cross-links relative and update `docs/README.md` when adding a durable document category.
- `docs/architecture/` and `docs/adr/` are critical governance paths: change them only for an architecture decision, and say so in the PR.
- `docs/history/` is an archive (old work items and the earlier agent process). Don't edit it; link to it.
