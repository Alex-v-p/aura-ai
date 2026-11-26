# deploy/compose

Compose overlays, the local launcher and the e2e runners for `compose.yaml`
at the repository root.

- [Local stack runbook](../../docs/runbooks/local-stack.md): which `-f` overlay
  and profile combinations exist, the `local-http.sh` launcher, Ollama relay,
  secrets, image pins, healthchecks, CSP and seccomp.
- [E2E runners runbook](../../docs/runbooks/e2e-runners.md): what each
  `run-*-e2e.sh` starts, needs and cleans up.

Quick start (bash or Git Bash, from the repository root):

```sh
cp .env.example .env
./deploy/compose/local-http.sh up
```
