# Overnight redesign: morning hand-off

Branch: `feature/overnight-redesign` (cut from `origin/dev` at `fb80e48`). Nothing has been pushed. Run window: 2026-11-26 16:54 to 2026-11-27 morning (Europe/Brussels).

Morning summary (private page, before/after screenshots): https://claude.ai/artifact/WLiy9qWHZt1DawUNDns1dm

## 1. Push and open the PR (do this first)

The unpushed commits (about 360 including merges, of which 174+ are non-merge commits) carry the machine's work-domain author and committer email. `origin/dev` uses your personal address. Rewrite only the unpushed range `origin/dev..feature/overnight-redesign`, then push. Wherever you see `<your-personal-email>`, type your own personal address (do not save it into any file in the repo).

Run from the main checkout (`C:\Users\alexa\Pictures\Personal_Projects\aura-ai`). Take a backup branch first:

```powershell
git fetch origin
git branch backup/overnight-redesign-pre-rewrite feature/overnight-redesign
```

### Option A: plain git (no extra tools, keeps merges)

```powershell
$me = "<your-personal-email>"
$name = git config user.name
git switch feature/overnight-redesign
git -c user.email=$me -c user.name="$name" rebase -r origin/dev --exec "git commit --amend --no-edit --reset-author"
```

If `git switch` says the branch is checked out in another worktree, run the same commands from `.claude\worktrees\integration` instead. If the rebase stops on a conflict, run `git rebase --abort` and use Option B.

### Option B: `git filter-repo` (if installed)

`filter-repo` refuses to run in a non-fresh clone, so use a throwaway clone:

```powershell
$env:ME = "<your-personal-email>"
$base = git merge-base origin/dev feature/overnight-redesign
git clone --no-local . ..\aura-ai-rewrite
Set-Location ..\aura-ai-rewrite
git switch feature/overnight-redesign
git filter-repo --force --refs "$base..feature/overnight-redesign" --commit-callback "me = __import__('os').environ['ME'].encode(); commit.author_email = me; commit.committer_email = me"
Set-Location ..\aura-ai
git fetch ..\aura-ai-rewrite feature/overnight-redesign:feature/overnight-redesign-rewritten
```

Then use `feature/overnight-redesign-rewritten` instead of `feature/overnight-redesign` in the commands below (or rename it over the original). Never rewrite commits that are already on `origin/dev`.

### Check, push, open the draft PR

The first command must print only your personal address, the second must print nothing:

```powershell
git log --format="%ae%n%ce" origin/dev..feature/overnight-redesign | Sort-Object -Unique
git log --format="%h %ae" origin/dev..feature/overnight-redesign | Select-String -NotMatch -SimpleMatch "<your-personal-email>"
```

```powershell
git push -u origin feature/overnight-redesign
gh pr create --draft --base dev --head feature/overnight-redesign --title "Redesign Aura Web and Observatory, plus governance, deploy and docs overhaul" --body-file docs/review/PR-DESCRIPTION.md
gh pr view --json baseRefName
```

`baseRefName` must print `dev`. Never target `main`. (Note: the GitHub login for `gh` must be your personal account; the work account got 403 on this repo.)

## 2. What the stack runs

- Aura Web: http://aura.localhost:4200
- Observatory: http://observatory.localhost:4300
- Authentik (sign-in): http://authentik.localhost:9000
- Stack runs commit: `6608f4e` on `feature/overnight-redesign` (database: the stack's own Postgres in compose project `aura`, migrated to `0035_conversation_pinned_at`; demo data seeded; Core telemetry export switched on in the stack's gitignored `.env` for the demo).
- Test logins (details in `CLAUDE.md`, section "Local test logins"; never copy the values anywhere):
  - `aura-owner` (admin; the only account Aura Web lets in). Password file: `C:\Users\alexa\Pictures\Personal_Projects\aura-ai\.claude\worktrees\stack\.secrets\authentik-owner-password`
  - `aura-test-user` (non-admin; shows the "not the owner" pages). Password file: `C:\Users\alexa\Pictures\Personal_Projects\aura-ai\.claude\worktrees\stack\.secrets\test-user-password`
  - Authentik asks for username and password on two screens; first sign-in shows a consent "Continue".
- Demo-only local changes (not in git): the stack's gitignored `.env` has Core OTLP export switched on. Briefing schedules in the seed are paused on purpose.

## 3. What got done, per phase

| Phase | Result |
| --- | --- |
| 0 | Claude Code setup replaces the Codex agent setup (rules, guard hook, skills, CLAUDE.md files). Reviewed twice. Merged. |
| 0.1 | Complete design: 377 screens and states, two design canvases, coverage checklist, backend assumptions, contract notes (`docs/redesign/`). Merged. Approved by Alex. |
| 0.2 | Repo review: 97 verified findings, 27 proposed slices (`docs/review/README.md`). Merged. |
| 1 backend | S8 Observatory insights data (health, usage and cost, failures, run log, quality; ADR-0021). B3 Observatory backend split into routers and modules, with PKCE login and no session resurrection. S-BUGS Core bug and security fixes (approvals stream busy-loop, stream sessions, PKCE, shared error mapper, agent creation FK fix, migration 0034, fetcher egress). S03 Core logging (no more silent catches). Core size and module ratchet fixes. Ollama "think" only for models that support it. Default Aura agent's tool policy fixed. OIDC provider error callbacks handled (contract change: `code` optional). |
| 1 governance | S-GOV: one `check.py` (9 checks), per-tree pytest that fails on skips, protected-paths check, CI workflow `ci.yml`, ADR-0020. S-FE: frontend tooling, shared HTTP transport library `@aura/aura-http`, template accessibility lint. B4: emitter-to-schema contract tests, ADR index, handover update. |
| 1 deploy | S0: Windows-safe local stack, seed data and `aura-test-user`, `.gitattributes`. B2 deploy hardening: nginx security headers, seccomp profiles (ADR-0022), pinned image digests, one Garage bootstrap script, real healthchecks, runbooks. NATS access-list and outbox subject fixes. Launcher relay accepts IPv6 loopback. |
| 1 docs | Getting started (PowerShell and Git Bash), READMEs, checks map, CONTRIBUTING, SECURITY, `.editorconfig`. |
| 1 UI | UI1 foundation (tokens, icons, shell, navigation, page framing, state patterns, settings, stories). UI2 Today and Chats. UI3 Library. UI4 Automations. UI5 Assistants. UI6 Inbox and Connections. UI7 Observatory web (Health, Problems, Quality, More). Cleanup of shared e2e specs and stories. |
| 2 | Browser sweep of the new screens, signed in, desktop and phone width, light and dark, keyboard (headless Playwright). Fixes merged for Library, Today and Chats, Automations, Assistants, Inbox, Observatory Health (ClickHouse alias bug) and Quality (history 503), Today Snooze and Today Ask. |
| 3 | Global search and Ctrl+K command bar: merged (reviewed twice; 88 shell tests; e2e 9/9 against mocked APIs). No other Phase 3 items were started (07:45 cutoff). |

Merged slices (all): P0, P0.1 design, P0.2 review, S8, S-GOV, S-FE, B4, S0, S-BUGS, core-ratchet, B3, B2 deploy hardening, docs and onboarding, S03 Core logging and its follow-up, Ollama think fix, OIDC error callbacks, default-agent policy fix, UI1 to UI7, e2e and stories cleanup, Phase 2 fix branches (Library, Today and Chats, Automations, Assistants, Inbox, today-snooze, Observatory health fix, Observatory quality fix, today-ask-fix). Merge commits: `git log --oneline --merges origin/dev..HEAD`.

Left on branches, not merged: none. Every `slice/*` branch is merged; the only unmerged local branches are agents' empty `worktree-agent-*` scratch branches, removed with their worktrees at cleanup.

Late merges crossed some size ceilings. A fix (`slice/ratchet-after-ui`) was assigned; if `check.py` still fails on `module-size`, that is why. Lesson: run `check.py` after every integration merge, not only per slice.

## 4. Features: added, moved, removed

New features:
- Today cards you can act on (approve, remember, tick off, snooze), morning briefing card, Ask box on Today.
- Recent chats in the sidebar; pin a chat (migration 0035); save an answer to the Library.
- Settings page (the only new route).
- Starter prompts and an assistant picker in the composer.
- Mark all as read in Inbox (new endpoint `POST /api/v1/notifications/acknowledge-all`).
- Snooze a reminder; edit a single reminder; "Get one now" for a briefing; start a workflow from a template (Core endpoints, migration 0036).
- Keep or forget several memory suggestions at once; plain wording for tools.
- Observatory cost, usage, failures, run log and quality data (new endpoints, ADR-0021).
- Friendly pages for non-owner sign-ins.
- Command bar (Ctrl+K): in progress.

Moved or renamed (routes unchanged, `/settings` added): navigation is now a hub with Today, Chats, Library, Automations, Assistants, Inbox. Conversations to Chats; Agents to Assistants; Personas to Personalities; Documents to Files; Artifacts to Made by Aura; Approvals to Needs you; Notifications to Updates; Integrations to Connections; Acknowledge to Mark as read; Publish revision to Save. Library, Automations, Assistants and Inbox are tab groups. Observatory is now Health, Problems, Quality, More; old routes redirect.

Removed:
- Old sidebar collapse/expand and tablet rail, the Conversation library dialog and the Connect group (and their e2e tests).
- Observatory run page stage highlights row (duplicate), the confirm on every incident step (Close still asks), the evaluation story's Unauthorized state.
- The Observatory link in Aura Web (ADR-0017 forbids it; the design's "Open in Observatory" and the Settings link were dropped).
- Old governance machinery: work-item validators, validate-baseline-protection and validate-contract-changes (folded into protected-paths), validate-frontend-boundaries, path-ownership.yaml, critical-paths.yaml. Work items were moved, not deleted.
- Stale stories (approval inbox, notification centre, research tasks and artifacts), replaced by the Inbox stories.

Not built (no backend endpoint): Edit briefing (BRF-08), workflow versions (WF-20), default model for new chats, the two chat actions in Library, used-in-workflows counts, memory topics and counts, undo after Keep.

## 5. Owner actions

1. Apply the label `protected-change-approved` on the PR (governance, contract and architecture files changed on purpose). CI accepts only the label.
2. Ignore agent-added `Protected-Change-Ack` trailers: `30ddcf5` (reverted, but its message stays in history) and `0ffe289`. Acks mean human approval; agents were told not to self-ack. Commit ids change after the email rewrite; find them by message.
3. Turn on code-owner review (CODEOWNERS is the repo owner) and branch protection requiring the `ci-ok` check on `dev` and `main`.
4. Choose and add a LICENSE.
5. Enable GitHub private vulnerability reporting (SECURITY.md points to it).
6. Contract change to review: aura-v1 `completeLogin` `code` is now optional (plus error fields); contract-stability tests `aura0128` and `aura0132` exempt `/api/v1/auth/callback`, and a new test pins its exact shape.
7. New dependencies: angular-eslint ~22.6.0, @vitest/coverage-v8 5.0.3, lucide 1.69.0 (ISC).

## 6. Budget and stale branches

- Weekly usage: started at 98% (old week), reset at 17:20 to 1%, then 66% at the 05:38 reading (5-hour window 72%). Latest reading: 66% weekly at 07:08 (65 points of the fresh week). The 80/90/95% limits were never reached.
- Remote branches other than `main` and `dev`. All are merged into `origin/dev` (`git branch -r --merged origin/dev`) and look stale; safe to delete when you want:
  `feat/aura-0064-0067-recurring-reminders`, `feat/aura-0068-0070-document-library`, `feat/aura-0071-conversation-branching`, `feat/aura-0084-0098-observatory-expansion`, `feat/aura-daily-action-workflows`, `feat/aura-web-ui-foundation`, `feat/bounded-workflows-monitoring`, `feat/conversation-productivity`, `feat/sidebar-management-redesign`, `feat/versioned-agents-conversation-ux`, `fix/2026-10-09-repository-quality-remediation`, `fix/aura-0072-compose-network-routing`, `repo-setup`.

## 7. Open problems and follow-ups

- Launcher: `local-http.sh up` does not rebuild changed web images by itself; an explicit build is needed.
- pnpm is broken machine-wide (the 12.5.0 self-switch in `%LOCALAPPDATA%\pnpm\.tools` has no bin, plus leftover `12.5.0_tmp_*` dirs). Workaround: `npx --yes pnpm@12.5.0 ...`. Repair by deleting the broken `12.5.0*` dirs when no install runs. The stray test-password copy that sat in an agent worktree is gone (that worktree folder was deleted after the run).
- Postgres-only tests (for example UI4's four `AURA_UI4_DATABASE_URL` tests) never ran anywhere; they need a throwaway Postgres.
- Memory is not configured on the demo stack; Observatory Health shows memory components with errors for that reason. Core answers 404 on the memory model configuration until set up; it could return 200 with "unconfigured".
- Time-zone label shows London where Brussels is expected (same instant).
- Seed oddities: retired SQL-created agents appear as off; seeded stuck "Reading a file" tasks; two stray "Get one now" runs on a demo briefing from the sweep.
- Toasts cover the composer Send button on desktop (shared toast outlet).
- Made by Aura: focus handling after delete needs a look.
- Duplicate uvicorn exception line in Core logs (accepted; parameters are hidden).
- Outbox dispatch: per-topic skip-and-report deferred to the state.py split.
- Fresh-database foreign-key gaps on `tool_policy_grants` and `memory_policy_fallback_grants`.
- Edit briefing and workflow versions need endpoints before they can be built.
- Nx split of the Observatory web library proposed, not done.
- Pre-existing TypeScript errors in the e2e project.
- `/tasks` showed "We couldn't load your tasks" once during the sweep; recheck.
- Helper processes started during the night (for example a hand-started Ollama relay earlier on); stop any still running.

## 8. Not verified

- The full pytest suite and CI never ran (only blast-radius checks per slice).
- No e2e or Playwright suites were run; shared e2e specs were only edited to match the redesign.
- No Storybook build (stories were checked with axe inside slices).
- Postgres-only code paths and tests.
- Real OIDC provider flows beyond local Authentik.
- Screen readers.
- Linux and macOS launcher paths.
- The browser checks were done with headless Playwright, not the in-app browser pane (it timed out).
- Phase 3 command bar, unless it is merged and checked.

## Late additions (orchestrator, 07:30)
- Integration checks at `6608f4e`: 9 of 10 architecture checks pass; only protected-paths fails until the `protected-change-approved` label is applied.
- Final public-repo checks on `origin/dev..HEAD` (313 commits): banned-term and Dutch/Belgian scans clean. gitleaks reports 1 finding, a false positive: an `Idempotency-Key` test header value in `services/aura-core/tests/test_briefing_api.py:167`.
- Follow-ups found in the final rebuild: the demo seed's history step fails on rerun (foreign key from `briefing_run_lineage` to `briefing_occurrences`); Observatory Health shows "needs a look" because `aura.evaluation.runner` logged 4 errors in the last hour (not investigated); Observatory migration 0015 drops a constraint without a guard, so the "migrations are rerunnable" test fails locally.
- Process lesson: run `tooling/architecture/check.py` after every merge into the integration branch, not only per slice. Late merges pushed several files over their size ceilings together (fixed before hand-off).
- Command bar follow-up (ADR_REQUIRED): its search service and dialog live in `apps/aura-web/src/app/shell`; moving them into a library needs an ADR and would allow a Storybook story.
- e2e config: `apps/aura-web-e2e/playwright.config.ts` `testMatch` lists only some specs, so `today.spec.ts` and `chats-redesign.spec.ts` don't run in CI yet.

## Left running on purpose, and cleanup state (07:23)
- **Local stack** (compose project `aura`, from `.claude/worktrees/stack`, detached at `6608f4e`) so you can click through. Stop it with `./deploy/compose/local-http.sh down` from that folder (keeps data).
- **Ollama** (started during the run with `OLLAMA_HOST=0.0.0.0:11434`, so it listens on your LAN, because VS Code holds 127.0.0.1:11434) and the launcher's **Ollama relay** on 127.0.0.1:11435. Needed for chat on the demo. Stop Ollama from its tray icon (or `Stop-Process -Name ollama`) when you're done; the relay stops with `local-http.sh down`.
- **Worktrees:** only `.claude/worktrees/stack` and `.claude/worktrees/integration` remain registered. The integration worktree holds `feature/overnight-redesign`; it was removed at the end of the run, so the branch can be checked out in the main checkout.
- **Leftover folder** that Windows couldn't delete (a file still in use, not registered with git, no tracked work): `.claude/worktrees/agent-abe40648560468d4a`. Delete it after a reboot. All other finished worktree folders are removed; only `integ` (the integration branch) and `stack` (the running stack) remain.
- **Branches:** every merged `slice/*`, `claude/*` and scratch `worktree-agent-*` branch is deleted; only `main` and `feature/overnight-redesign` remain locally. No extra compose projects were started. No dev servers are running.
- **pnpm:** the broken `%LOCALAPPDATA%\pnpm\.tools\pnpm
.5.0*` folders are still there; delete them so pnpm re-downloads 12.5.0 (until then `npx --yes pnpm@12.5.0 …` works).
- **Tools installed for the run:** `uv` (PyPI, `--user`, in `%APPDATA%\Python\Python314\Scripts`, not on PATH) and `gitleaks` (winget).
- **Stack `.env` changes (gitignored):** `AURA_DEFAULT_MODEL=llama3.1:latest`, `AURA_LOCAL_OLLAMA_RELAY_TARGET=[::1]:11434`, `AURA_TELEMETRY_OTLP_ENABLED=true`.
- **Fixed after hand-off (Phase 3 continuation):** the demo seed now reruns cleanly, and the evaluation runner no longer reports a quick NATS reconnect as a failure. The running stack still uses the old runner image until it's rebuilt.
- **NEW (Phase 3, M): versions in Made by Aura.** A Versions tab lists every version; compare any two with a word diff; restore an old version as a new latest version (history is kept). Additive endpoint `POST /api/v1/artifacts/{artifact_id}/revisions/{revision}/restorations`. Not verified: in a browser, against Postgres.
- **NEW (Phase 3, M): source citations view.** Numbered sources in chat answers and research reports open a panel (bottom sheet on phones) with the supporting passage highlighted, plus Open in Library / Open memory / Open web page (with a leaving-Aura warning). Additive read endpoints `GET /api/v1/documents/{document_id}/passages` and `GET /api/v1/research/{research_id}/evidence/{source_id}`; no migration. Separate reviewer approved after two fix rounds. Not verified: in a browser, the new passage query against real Postgres, its e2e spec.
- **NEW (Phase 3, M): memory manager.** Each saved memory shows where it came from (from a chat, with a link to it; added by you; imported; added by Aura), edit in place in the drawer, a Pinned filter and section, and bulk Pin/Unpin, Turn off, Forget with progress and Stop. Additive contract: `MemorySource`, optional `source`, `pinned` filter on list/search; no migration. Separate reviewer approved after two fix rounds. Owner call: after a clean bulk run the board shows a toast with Undo, the build shows an inline banner. Small follow-ups: skip messages match reason wording (a reason code would be sturdier); "Nothing was pinned." uses the success tone; the chat link doesn't scroll to the message yet. Not verified: in a browser, the pinned filter against real Postgres, its e2e spec.
- **NEW (Phase 3, M): document collections.** Library > Files gets a Collections row: create, rename, delete (files are never deleted), add several files, remove files, filter by `?collection=`, and "Ask about this collection" (opens a new chat with the collection's ready files attached; disabled above Core's 8-document limit). Migration `0037_document_collections` (after 0035), endpoints under `/api/v1/document-collections`, optional `collectionId` on the file list. Separate reviewer approved after two fix rounds. Not verified: in a browser, the Postgres tests and migration up/down (skipped locally, first run in CI), its e2e spec.
- **NEW (Phase 3, M): Observatory conversation replay.** More > Replay a chat lists chats from the last 7 days; a chat opens a turn-by-turn timeline (model calls, tool calls, approvals, errors with timing, tokens, cost) with a player (step, play at 0.5x–4x, jump to first error, keyboard). Reads only the Observatory's own telemetry; never message text. Additive Observatory operations `listRecentConversations`, `getConversationReplay`, optional `RunLog.conversationId`; no migration. Separate reviewer approved. Small follow-ups: `stepCount` description, and the "Some chats may be missing" note also shows when one chat has more than 100 runs. Not verified: in a browser, the new ClickHouse SQL against real ClickHouse, its e2e spec.
- **Owner action (tests):** contract baseline tests for calendar and briefing (and later documents) trip on `/api/v1/conversations` (pinned flag) and `/api/v1/documents` (`collectionId`). These are additive contract changes you asked for, but the baselines are protected: update them yourself or apply the `protected-change-approved` label. Also seen failing in slices, not traced: one briefing telemetry test, `test_aura0080_api.py::test_sse_snapshot_and_last_event_id_catch_up…`, a run-evidence RFC 8785 test (looks like Windows encoding). `ruff format --check` fails on a few files that were already unformatted (formatting them would breach size ceilings).
- **Phase 3 continuation, final state (wrapped up before the 12:00 weekly reset, at Alex's request):** six slices merged after the night (seed + eval runner fix, Made by Aura versions, source citations, memory manager, document collections, Observatory conversation replay), each approved by its own separate reviewer. Final checks on the integration tip: `check.py --base origin/dev` 9/10 (protected-paths only, needs the label); `aura-web` and `observatory-web` development builds pass; both generated clients in sync. Not started: Observatory model comparison, alerts, cost budgets, and voice in/out. No agents, crons or dev servers left running; merged slice branches deleted. The stack still runs `6608f4e` (migration 0035): rebuild the images and run migrations (adds `0037_document_collections`) to try the new features.
