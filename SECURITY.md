# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately, not in a public issue, pull request or discussion.

Use GitHub's private vulnerability reporting for this repository: open the **Security** tab and choose **Report a vulnerability** (or go to `https://github.com/Alex-v-p/aura-ai/security/advisories/new`). Include what is affected, how to reproduce it, and the impact you expect. The report stays private between you and the maintainer until a fix is published.

<!-- maintainer: private vulnerability reporting must be enabled under Settings → Code security; until then the button above does not appear. -->
If the **Report a vulnerability** button is not available, open a public issue titled "Security contact request" that contains **no details** of the problem; the maintainer will reply with a private channel.

If you found a secret committed to the repository, report it the same way and don't use it.

## Supported versions

Aura AI is pre-release. There are no released versions; fixes land on `dev` and reach `main` from there. Only the current `main` and `dev` branches are supported.

## Scope

- **Local-first.** Aura is built to run on your own machine. The `deploy/compose/local-http.sh` stack is a **development stack only**: it serves plain HTTP, binds to `127.0.0.1`, and uses local test accounts and generated local secrets ([`docs/runbooks/local-stack.md`](docs/runbooks/local-stack.md)). Never expose it to a network or the internet, and don't report findings that depend on doing so.
- **In scope:** the code in this repository (services, frontend, contracts, deployment assets, tooling and CI workflows), including breaks of the Core/Observatory isolation or of service-owned data that leak data across a boundary.
- **Out of scope:** vulnerabilities in third-party dependencies that are already public (report those upstream; Dependabot raises update PRs here), and the fictional demo data and test credentials described below.

## What is in place

- **Secret scanning.** gitleaks runs on staged changes in pre-commit (`node scripts/gitleaks.mjs`) and over the full commit range of every PR and push in CI ([ADR-0020](docs/adr/0020-continuous-integration.md)).
- **Protected paths.** Contracts, evaluation baselines and thresholds, and the rule files themselves (`tooling/`, `.github/`, `.claude/`, `CLAUDE.md`, `docs/adr/`) need an explicit, reviewed acknowledgement to change ([`docs/development/checks.md`](docs/development/checks.md#protected-paths)).
- **Guard hook.** AI agent sessions run with a guard hook that blocks reading `.env*` and `.secrets/`, pushes to `main`/`dev`, force pushes and edits of protected files ([ADR-0019](docs/adr/0019-claude-code-development-workflow.md)).
- **No secrets in the repository.** `.env*` (except `.env.example`) and `.secrets/` are gitignored; real values never belong in commits, docs or issues.

## Test credentials

Passwords, tokens, keys and DSNs that appear in tests, fixtures, `.env.example` and CI service containers are fake, fixture-only values for disposable local or CI databases. They are not real credentials and are not a vulnerability by themselves.
