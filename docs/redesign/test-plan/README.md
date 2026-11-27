# Phase 2 browser test plan

Hand checks for every row of [`../coverage.md`](../coverage.md) (377 rows), one file per area. Each numbered check starts with the coverage row id it tests, for example `[TODAY-03]` or `**OBS-H-01**`. Mark each one Pass, Fail (with a screenshot) or Skip (with the reason). A check marked *(setup)* needs a developer to fake a server state.

## Index

| Area file | Coverage rows | Rows covered | Checks |
| --- | --- | --- | --- |
| [shell.md](shell.md) | SHELL-01–13, SET-01–04 (shared with inbox.md) | 17 | 126 |
| [today.md](today.md) | TODAY-01–15 | 15 | 129 |
| [chats.md](chats.md) | CHAT-01–32 | 32 | 170 |
| [library.md](library.md) | RES-01–17, FILE-01–13, MADE-01–09 | 39 | 214 |
| [automations.md](automations.md) | REM-01–20, BRF-01–16, WF-01–24 | 60 | 281 |
| [assistants.md](assistants.md) | ASST-01–23, PERS-01–14, MEM-01–31 | 68 | 308 |
| [inbox.md](inbox.md) | INBOX-01–21, TASK-01–15, CONN-01–13, SET-02 | 50 | 132 |
| [observatory.md](observatory.md) | OBS-H-01–22, OBS-P-01–26, OBS-Q-01–28, OBS-M-01–21 | 97 | 286 |
| **Total** | **377** | **377** | **1,646** |

"Checks" counts numbered steps that carry a row id. The five "Known design conflicts" notes at the end of observatory.md are not counted: they ask you to report which wording shipped.

## Coverage rows with no check

The completeness pass found **11 rows** with no numbered check. Each was only named in a "not testable by hand" note:

| Row | What it is | Added to |
| --- | --- | --- |
| INBOX-07 | Decision failed / unconfirmed / changed elsewhere | inbox.md › G, checks 113–119 |
| TASK-10 | Live updates reconnecting banner | inbox.md › G, checks 120–122 |
| TASK-11 | Source not available | inbox.md › G, checks 123–125 |
| CONN-04 | Calendar connected success banner | inbox.md › G, checks 126–127 |
| CONN-06 | Needs to reconnect | inbox.md › G, checks 128–129 |
| CONN-08 | Disconnect being confirmed | inbox.md › G, check 130 |
| CONN-09 | Calendar disabled / unavailable | inbox.md › G, checks 131–132 |
| OBS-H-09 | Sign-out could not be confirmed | observatory.md › L, checks 274–275 |
| OBS-H-10 | Owner sign-in temporarily unavailable | observatory.md › L, checks 276–277 |
| OBS-H-21 | Stale / disconnected / partial data banner | observatory.md › L, checks 278–281 |
| OBS-Q-17 | Quality partial / rejected data banner | observatory.md › L, checks 282–286 |

All 377 rows now have at least one check. Most of the added checks are *(setup)*, but you can force the offline, second-tab and signed-out ones yourself.

## Order for the sweep

Priority areas come first. Inside each area, work top to bottom and leave the *(setup)* checks for one session with a developer at the end.

1. **[shell.md](shell.md)**: sidebar, top bar, account menu, theme, sign-in. Every other area depends on these, so a failure here blocks the rest.
2. **[today.md](today.md)**: the landing page. It links into chats, reminders, approvals and research.
3. **[chats.md](chats.md)**: new chat, thread, composer, files, all chats.
4. **[library.md](library.md)**: Research, Files, Made by Aura.
5. **[automations.md](automations.md)**: Reminders, Briefings, Workflows. Run "Weekly order check" here once, because Inbox and the Observatory use that run.
6. **[assistants.md](assistants.md)**: Assistants, Personalities, Memory.
7. **[inbox.md](inbox.md)**: Needs you, Updates, Tasks, Settings › Connections. It needs the approvals and tasks that steps 2–6 create.
8. **[observatory.md](observatory.md)**: last, so the runs from steps 3–7 are there to inspect.

Then do the developer-assisted *(setup)* checks from every file in one batch, starting with inbox.md › G and observatory.md › L.
