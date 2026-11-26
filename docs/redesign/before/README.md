# Before: what a non-technical user sees today

Captured 26 November 2026 on the local stack (dark theme, owner session, empty demo data). Desktop shots are 1280×800 scaled to the pane; phone shots are 375px.

## Aura Web: problems

**Broken or unfinished styling**
- Empty states on Made by Aura and Tasks render their help text at a huge size: "Complete research to create a cited report." and "Research and background work will appear here…" (`aura-12`, `aura-20`).
- The sidebar scrolls inside itself, so Automate, Connect and Activity sit below the fold on a 800px-high screen. The Preferences button is pinned underneath (`aura-01`).
- On Today, "Conversations" wraps to "Conversation / s" in the "Pick up where you left off" card (`aura-01`).
- Page widths differ for no reason: Reminders ~580px, Briefings ~690px, others full width. Each also has a different header layout (`aura-13`, `aura-14`).
- The Review queue's tabs wrap onto two lines, with Settings under Records (`aura-08`).
- The chat header shows three unlabeled icons. The composer has two identical "+" buttons (`aura-02`).
- Status chips like "Live updates paused" and "Connecting…" sit in different corners on every page (`aura-16`, `aura-18`, `aura-19`).

**Confusing words**
- Eyebrows: "Personal operating view", "Mission control", "Creative library", "Governed web research", "Authoritative source snapshots", "Memory governance", "Delivery updates".
- "every action kept in its canonical workspace", "immutable revision history", "bounded", "durable", "ephemeral preview", "grounding".
- Research modes show raw budgets: "90 seconds default · 6 sources · max 6" (`aura-11`).
- Calendar shows the raw state "disconnected · Reads disabled · Available actions: connect" (`aura-21`, `aura-22`).
- Briefing setup asks for an "Active agent revision" (`aura-15`).

**Flows that end badly**
- The first chat shows the error "The configured default model is unavailable", with no button to fix it (`aura-02`).
- The agent wizard has 6 steps and the persona wizard 4, for mostly three text fields (`aura-04`, `aura-06`).
- Today cards only link elsewhere. Nothing can be done in place.
- The sidebar has 17 links in 7 groups. Notifications, Approvals and Tasks are three places for "what needs me".

## Observatory: problems

- The header reads "Operational metadata · Private operational monitoring · governed evidence is owner-disclosed" (all shots).
- Overview leads with lifetime counters ("Observations 40", "Runs 0 cumulative derived run projections") and ingest counters (accepted, rejected, duplicates, malformed, storage failures). It doesn't say whether Aura is OK (`observatory-01`).
- There are 11 destinations in 4 groups (Monitor, Analyze, Evaluate, Operate), and Operations and Retention sit below the fold.
- Trace is an empty page that only says "Select a run…" (`observatory-03`).
- Components has squashed stat boxes and the "Showing 25 of 25 components" label wraps badly. Rows show ids like `aura.observatory.alerting` (`observatory-04`).
- Workflows, Analytics and Compare open with UTC windows, buckets, aggregations and "bounded query" forms (`observatory-05`, `06`, `07`).
- Evaluations opens on an error: "Evaluation views were rejected: history". It has 10 tabs (`observatory-08`).
- Experiments shows two stacked warnings ("Partial snapshot", "Some experiment sources are unavailable") before any content (`observatory-09`).
- On a phone, the header takes about a third of the screen, and the only visible tab label is "Overview" (`observatory-01-overview-phone`).

## Not captured

- Detail pages that need data (a chat with messages, an agent or persona detail, a research report, a workflow run). The demo data is empty.
- The Preferences popover and the conversation library filters.
- Light theme. The stack ran in dark mode.
