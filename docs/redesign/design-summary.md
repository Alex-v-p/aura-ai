# Aura redesign: design summary

The single design for the overnight redesign of Aura Web and the Observatory. Slice sessions build from this file and the design canvas.

- **Design canvas:** https://claude.ai/artifact/MTYqU24monkcrQRkwXMAjZ (private to the owner until shared). Pages: Start here · Aura app · Page specs · Observatory · What changed.
- **Before screenshots:** `docs/redesign/before/`.
- **Principle:** keep every feature; move rare and technical things behind "Advanced", tabs, or the item's own page. Every current URL keeps working.

## 1. Tokens

Same names as `frontend/apps/aura-web/src/styles.css` (and `docs/design/foundations.md`), with gaps filled. New roles are marked *new*. The Observatory uses the same values under its own `--obs-` prefix (keep its token file separate, per the architecture's isolation rule).

### Color

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--canvas` | `#FCF9FA` | `#121012` | Page background |
| `--surface` | `#FFFFFF` | `#191619` | Cards, panels, inputs |
| `--surface-subtle` | `#F7F1F3` | `#211D20` | Sidebar, user message, quiet groups |
| `--surface-raised` | `#FFFFFF` | `#292428` | Menus, dialogs, drawers |
| `--surface-sunken` *new* | `#F2EAED` | `#0E0C0E` | Hover rows, skeletons, neutral pills |
| `--text` | `#2A2225` | `#F7F0F3` | Body text |
| `--text-muted` | `#6F6267` | `#B9ABB1` | Supporting text |
| `--border` | `#E4DADE` (was `#DED4D8`) | `#3A3237` (was `#40383D`) | Dividers only |
| `--control-border` | `#8A747D` | `#7B6F76` | Inputs and required control edges (≥3:1) |
| `--accent` | `#A84F70` | `#E4A3B9` | Primary button, current nav, selection |
| `--accent-hover` | `#8E3F5E` | `#F0B6C8` | Hover or pressed |
| `--accent-subtle` (`--accent-soft` in code) | `#F8DDE6` | `#432735` | Current nav background, chips |
| `--accent-text` *new* | `#8E3F5E` | `#F0B6C8` | Links and accent text on light surfaces (AA) |
| `--on-accent` | `#FFFFFF` | `#2A111B` | Text on accent |
| `--focus` | `#326FA8` | `#8FC4F2` | 2px focus ring, 2px offset |
| `--success` / `-surface` / `-text` | `#287A52` / `#EAF6EF` / `#1B5C3C` | `#78D6A2` / `#1D3428` / `#B6EBC9` | Done, healthy |
| `--warning` *new* / `-surface` / `-text` | `#956A16` / `#FFF7DF` / `#725014` | `#E4BE68` / `#3C301C` / `#F3D58F` | Needs you, attention |
| `--danger` / `-surface` / `-text` | `#B33A4A` / `#FFF0F2` / `#8C2534` | `#F29AA5` / `#3D2026` / `#FFC4CA` | Failed, destructive |
| `--info` *new* / `-surface` / `-text` | `#326FA8` / `#EDF5FC` / `#245B8A` | `#8FC4F2` / `#1E3041` / `#B7DDFB` | Running, neutral notices, NEW tag |
| `--disabled` | `#DDD3D7` | `#4D4148` | Keep as is |

Shadows: `--shadow-sm: 0 1px 2px rgb(42 34 37 / .06)` (dark `rgb(0 0 0 / .4)`), `--shadow-md: 0 8px 24px rgb(42 34 37 / .10)` (dark `0 10px 28px rgb(0 0 0 / .45)`). Borders for cards, shadow only for floating layers.

### Type, space, shape

- **Font:** Figtree (UI, OFL) + JetBrains Mono (code, OFL), self-hosted woff2; fallback `ui-sans-serif, system-ui, 'Segoe UI', sans-serif`. Replaces Inter.
- **Scale:** 28/700 page title · 20/650 section · 16/650 card title · 15/400 body (base) · 14/600 label and button · 13/400 meta · 12/600 nav section label. Line height 1.5 body, 1.2 headings. Tabular numbers in tables.
- **Space:** 4, 8, 12, 16, 24, 32, 48, 64.
- **Radius:** `--r-sm` 8 (controls) · `--r-md` 12 (cards, menus) · `--r-lg` 16 (composer, panels) · `--r-xl` 24 (dialogs).
- **Layout:** sidebar 248px · top bar 56px · content max 1120px (1280 for tables) · gutters 40px desktop, 16px phone · page breakpoint 760px (sidebar becomes a drawer) · buttons and inputs 38–40px tall, 44px on touch.
- **Icons:** Lucide, 1.8 stroke; 18px nav, 16px buttons, 20px top bar. Replace ☰ ✦ ＋ ••• glyphs (keep ✦ only inside the brand mark).
- **Theme:** follows the OS by default; Auto / Light / Dark in the account menu and Settings › Appearance (the existing `aura-theme-select`).

## 2. Navigation map

Chosen by a judge panel from three directions (lean groups, hub and spaces, chat-centric): **hub and spaces**. No route changes: only the shell, labels and tab strips change.

```
[+ New chat]
Today                      /today
Chats                      /conversation, /conversation/:id
  · 5 recent chats + "All chats"
Library                    tabs: Files /documents · Research /research · Made by Aura /artifacts (opens on last tab)
Automations                tabs: Reminders /reminders · Briefings /briefings · Workflows /workflows
Assistants                 tabs: All assistants /agents · Personalities /personas · Memory /memory
Inbox (badge = approvals)  tabs: Needs you /approvals · Updates /notifications · Tasks /tasks
────────
Settings                   Appearance · Connections /integrations · Advanced (models, link to Observatory)
Account                    name, theme, sign out
```

Sub-pages stay on their routes: `/agents/:id/tools` = assistant tab "What it can use"; `/agents/:id/memory` = "What it remembers"; `/memory/candidates` = chip "To review"; `/memory/settings` = chip "Options"; `/reminders/series/:id` = "Repeats"; `/briefings/:id/occurrences/:oid` = "Past briefings"; `/workflows/:id/instances/:iid` = "Run history". `/settings` is the only new route.

Renamed labels (UI only): Conversations → Chats · Agents → Assistants · Personas → Personalities · Documents → Files · Artifacts → Made by Aura · Approvals → Needs you · Notifications → Updates · Integrations → Connections · Acknowledge → Mark as read · Inspect runs → Details (advanced) · Publish revision → Save (versions kept under History).

Phone (≤760px): top bar with menu, Aura, Inbox, + New chat; the menu opens the same sidebar as a drawer. Tabs become a horizontally scrolling strip. A chat opens full screen with Back.

## 3. Pages and owners-to-be

Proposed slices (one branch each). **Slice 1 builds every shared piece first**; the others consume it and don't duplicate it.

| Slice | Pages / pieces | Main code |
| --- | --- | --- |
| 1. Shell and foundations | Tokens, Figtree, sidebar + mobile drawer, page header with tabs (`aura-tabs`), state patterns (extend `aura-state-panel`, `aura-loading-state`, `aura-status-message`), Settings page (Appearance, Advanced), account menu | `apps/aura-web/src/styles.css`, `apps/aura-web/src/app/shell`, `libs/shared/ui`, `libs/shared/layout` |
| 2. Today and Chats | Today, chat, new chat, all chats list, chat details drawer | `libs/aura/daily-action`, `libs/aura/interaction/conversations` |
| 3. Library | Files, Research, Made by Aura | `libs/aura/knowledge/{documents,research,artifacts}` |
| 4. Automations | Reminders, Briefings, Workflows | `libs/aura/automation/{reminders,briefings,workflows}` |
| 5. Assistants | All assistants, assistant page (+ tools, memory tabs), Personalities, Memory | `libs/aura/interaction/{agents,personas}`, `libs/aura/knowledge/memory` |
| 6. Inbox and Connections | Needs you, Updates, Tasks, Connections + calendar | `libs/aura/governance/approvals`, `libs/aura/automation/notifications`, `libs/aura/activity/tasks`, `libs/aura/integrations/calendar` |
| 7. Observatory web | Health, Problems, Quality, More (+ redirects from old destinations) | `apps/observatory-web`, `libs/observatory` |
| 8. Observatory data gaps (optional, needs ADR) | Cost (input tokens + price table), logs stream, per-run error message, quality rollup | `services/aura-observatory` |

## 4. State patterns

Six shared patterns (canvas: Start here › State patterns). Build once in `libs/shared/ui`.

| Pattern | Rule |
| --- | --- |
| Empty | What belongs here + one button. With filters: "Nothing matches these filters" + Clear filters. Never an error tone. |
| Loading | Skeleton in the content's shape; title and actions stay. "Still loading…" after 8s. Long jobs show steps ("Reading 4 of 12 sources") + Stop. |
| Error | What happened, what's safe, what to do; next to the failed thing; input kept; "Details" = sanitized reference, never a stack trace. |
| Success | Toast 5s with Undo or next step for routine actions; inline banner for big results. No modals. |
| Long content | Titles truncate with tooltip, summaries clamp to 2 lines, lists page by 50 with "Load more", tables scroll inside their box with sticky header. Nothing overflows at 375px. |
| No permission | Name the action, not the policy; no retry; hide actions a user can never take; "Needs approval" where approval is possible. |

| Page | Empty | Loading | Error | Success | Long content | No permission |
| --- | --- | --- | --- | --- | --- | --- |
| Today | "You're all caught up" + suggestions | Card skeletons | Per card, rest still loads | Toast on done/snooze, Undo | Max 5 per section + See all | — |
| Chat | Welcome + 4 starter prompts | Thinking dots, streamed text | Inline under the reply, draft kept | — | Collapse steps, code scrolls | Tool needs approval |
| Chats (all) | "Your chats will appear here" | Row skeletons | Banner + retry | Toast rename/archive, Undo | Truncate titles, load more | — |
| Library › Research | Explainer + Start research | Step progress | Failed step + Retry step | Banner "Research finished" | Sources collapse after 5 | Web access off: explain |
| Library › Files | Upload prompt | Rows; per-file upload progress | Per file "Couldn't read this file" | Toast "3 files added" | Pages of 50; preview scrolls | No delete on shared files |
| Library › Made by Aura | "Things Aura makes for you show up here" | Card skeletons | Banner + retry | Toast save/export | Preview clamps, open full | — |
| Automations › Workflows | Templates gallery | Run timeline skeleton | Failed step highlighted | Banner "Workflow published" | Runs paginate; steps collapse | Publishing needs owner |
| Automations › Reminders | Quick-add example | Row skeletons | Inline on save | Toast "Reminder set for Fri 09:00" | Grouped by day | — |
| Automations › Briefings | "Get a morning summary" + Create | Card skeletons | Failed delivery banner | Toast "Briefing scheduled" | Past briefings paginate | — |
| Assistants | One default assistant always exists | Card skeletons | Banner + retry | Toast "Saved" | Instructions box scrolls | Tools tab read-only |
| Assistants › Personalities | "Give Aura a voice" + Create | Card skeletons | Banner + retry | Toast "Saved" | Description clamps | — |
| Assistants › Memory | "Aura hasn't saved anything yet" | Row skeletons | Banner + retry | Toast forget/keep, Undo | Group by topic, load more | Options owner-only |
| Inbox (Needs you, Updates) | "Nothing needs you" | Row skeletons | Banner + retry, decision kept | Toast "Approved" | Grouped by day | Approve hidden for non-owners |
| Inbox › Tasks | "Nothing running" | Row skeletons | Failed pill + reason | Done pill | Filter + paging | — |
| Settings › Connections | Card per service | Card skeletons | "Needs to reconnect" warning | Banner "Calendar connected" | — | Owner-only connect |
| Settings | — | Field skeletons | Inline per field | "Saved" next to button | — | Admin sections hidden |
| Observatory | "No runs in this period" | Chart/row skeletons | Shared banner; last good data with timestamp; never green on stale data | — | Tables scroll in box | Sign-in page for non-owners |

## 5. Observatory structure

Separate app, four top tabs (judge panel picked this over a single scrolling page and an incident-first landing):

- **Health** (landing, was Overview): verdict ("Everything is working" / "Something needs a look" / "Can't check right now"), today's answers and failures, speed, waiting, background work, "Needs a look" (max 3 links), usage last 7 days (output words, by model), cost ("Not tracked yet"). Old self-monitoring metrics behind "Show technical details".
- **Problems** (was Runs + Trace + live alerts and incidents): tabs Failed · Slow · Alerts · Incidents → run page: What happened → Steps → Details (logs "Not collected yet") → Compare with a good run. "See all runs" keeps the full runs table and filters.
- **Quality** (was Evaluations): pass rate and trend, "Got worse" regressions → before/after → example cases → run; latest checks; setup in More.
- **More**: Activity charts (Analytics, saved queries) · Compare two runs · Experiments and baselines · Alerts and dashboards (rules, silences, dashboards, notes) · Parts of Aura (components, deployments) · Automations (workflow monitoring) · Storage and cleanup (Retention).

Data gaps (honest empty states now, backend later): cost (needs input tokens + price table), logs (no log stream), per-run error message (only error class), quality rollup over time.

## 6. New features

S = under 2h, M = half a day, L = needs backend work and an ADR first. Suggested for tonight: every S, plus "Edit a single reminder".

| Feature | Where | Size | Note |
| --- | --- | --- | --- |
| Act on Today cards (approve, remember, tick off, snooze) | Today | S | Reuses the existing approval, memory and reminder APIs |
| Recent chats in the sidebar | Shell | S | |
| Settings page | `/settings` | S | The only new route |
| Starter prompts + assistant picker in the composer | New chat | S | |
| Mark all as read | Inbox › Updates | S | Needs a bulk call, or loops over the existing one |
| Keep or forget several memory suggestions at once | Memory › To review | S | |
| Snooze a reminder | Today, Reminders | S | |
| Morning briefing card | Today | S | |
| Edit a single reminder | Reminders | M | Needs an update endpoint |
| Pin a chat | Chats | M | Needs a pinned flag |
| "Get one now" for a briefing | Briefings | M | Needs a manual trigger |
| Start a workflow from a template | Workflows | M | Needs a small template catalogue; steps are limited to the 4 real kinds |
| Save an answer to Library | Chat | M | |
| Cost, logs, per-run error message, quality rollup | Observatory | L / L / M / S | Shown as honest "Not tracked yet" states until built |

## 7. Where the detail is

- `docs/redesign/canvas/`: a copy of the canvas source (`*.dc.html` + `aura.css` + `canvas.json`). Open any `.dc.html` in a text editor for exact markup and copy. `aura.css` is a working token and component sheet.
- `docs/redesign/before/`: screenshots and a list of current problems.
- Canvas "Page specs": layout, actions, filters, menus and "where it leads" for every page not drawn at full fidelity (Memory, Tasks, Reminders, Briefings, Inbox, Connections, Settings, Chats list, chat options, assistant create).
- Canvas "What changed": what changed and why per area, NEW features, and the moved/removed list.
- Builders' backend notes, to check before building:
  - Workflows only start by hand (no schedules), and the steps can't send email.
  - "Used in N workflows" has no count.
  - Research failures have no Retry; the design starts a new research with the same question.
  - Files have no progress percentage.
  - "Made from" needs a title lookup.
  - Observatory figures for answers today, speed tiles and words by model need summary queries.
