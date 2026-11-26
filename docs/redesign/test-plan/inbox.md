# Phase 2 browser checks: Inbox (Needs you, Updates, Tasks) and Settings › Connections

Open **http://aura.localhost:4200**, signed in as the owner, on a desktop window (wider than 760px) unless a step says otherwise. Demo data is fictional; names in the canvas ("Friday wrap-up", "Order timber for the shed") will differ from the local stack, so check the *pattern* of the copy and use whatever demo item is on screen (for example a request from "Weekly order check" or "Trip packing nudge"). Each line: what to do → what you should see. `[ID]` is the row in `docs/redesign/coverage.md`. Write Pass / Fail / Blocked next to each number.

## A. Inbox header and badge

1. [INBOX-20] Look at the sidebar Inbox item on any page → a small number badge equal to the waiting approvals; no badge at all when nothing waits.
2. [INBOX-01] Click Inbox in the sidebar → opens Needs you (/approvals) if anything waits, otherwise Updates (/notifications).
3. [INBOX-01] Read the header → title "Inbox", subtitle "What's waiting for your OK, and what Aura has been up to.", tabs Needs you · Updates · Tasks with count pills.
4. [INBOX-01] Hover or focus the info icon on the Tasks tab → tooltip "Work Aura is doing in the background".
5. [INBOX-01] Click each tab in turn → URL becomes /approvals, /notifications, /tasks; the header and tabs stay in place.
6. [INBOX-01] Reload /approvals and watch → title and tabs show at once; counts show a dash until loaded, then numbers.

## B. Needs you (/approvals)

7. [INBOX-02] On Needs you, look at the chips → "Waiting" (selected, with count) and "Decided".
8. [INBOX-02] Read the list → line "Expiring soonest first"; each row has a title, who asked or which workflow step, "expires in …", and a "Needs you" pill.
9. [INBOX-02] Check the order → soonest expiry at the top, one flat list, no day headings.
10. [INBOX-04] Click a reminder or command request row → side panel opens, URL becomes /approvals/:id.
11. [INBOX-04] Read the panel → label "REQUEST", "Needs you" pill, title, "Aura is waiting for your OK before it does this.", a "WHAT WILL HAPPEN" block, "Who asked", "Expires" (relative + exact time).
12. [INBOX-04] Check the buttons → "Approve" (primary) and "Decline"; note "Your decision is final. If you decline, nothing is added."; link "Open the chat it came from".
13. [INBOX-04] Click "Open the chat it came from" → the source chat opens (/conversation/:id); Back returns to the request.
14. [INBOX-10] Click "Advanced" → expands in place with Tool + version, Approval ID, Proposal ID, Revision, Created, Updated, raw Expires; IDs in monospace, full length, each with a copy button.
15. [INBOX-10] Click a copy button → toast "Copied".
16. [INBOX-04] Press Escape (or ×) → panel closes, list shows, focus is back on the row you opened.
17. [INBOX-05] Open a workflow-step request (for example from "Weekly order check") → workflow name, "step N", a short done / now / next step list, and what happens next in plain words.
18. [INBOX-05] Click "Open workflow run" → Run history page /workflows/:id/instances/:iid.
19. [INBOX-09] On a Waiting row, open the … menu → items "See details", "Approve…", "Decline…".
20. [INBOX-09] Choose "Approve…" → the request panel opens with the Approve button focused (nothing is decided yet).
21. [INBOX-08] Click Approve on a workflow request → buttons show "Saving…", then toast "Approved. "<workflow name>" will continue." with link "See decided"; no Undo.
22. [INBOX-08] Watch after the toast → the request leaves Waiting, the Waiting count and sidebar badge drop by one, and the next waiting request opens (or the panel closes if none).
23. [INBOX-08] Decline a reminder request → toast "Declined. Nothing was added." with "See decided".
24. [INBOX-08] Click "See decided" in a toast → /approvals with the Decided chip selected.
25. [INBOX-03] On Decided → rows grouped by day, newest first; pills Approved / Declined / Expired / Canceled; approved rows show a run word (Waiting to run, Queued, Running, Done, Couldn't finish); expired rows show "Didn't run".
26. [INBOX-06] Open a decided row → read-only panel with status pill and "This decision is final"; no Approve/Decline buttons.
27. [INBOX-06] Open an expired row (if any) → copy "The assistant didn't go ahead".
28. [INBOX-02] Decide every waiting request, then view Waiting → "Nothing needs you" + "When an assistant wants to do something that needs your OK, it waits here." + button "See past decisions"; no error tone; no sidebar badge.
29. [INBOX-21] Visit http://aura.localhost:4200/approvals/not-a-real-id → "We can't find this request", "It may have been deleted, or the link is wrong.", button "Back to Needs you" → /approvals.
30. [INBOX-12] Open a chat or workflow run that is paused on an approval (if the demo has one) → card with "Needs you" pill and Approve / Decline / See details or "Open in Inbox" → /approvals/:id.
31. [INBOX-11] Go to /today with a waiting request → it shows as a card in the "Needs you" section; Approve gives the same toast sentence with link "View".

## C. Updates (/notifications)

32. [INBOX-13] Open Updates → chips "Unread" (count) and "All"; hint "Opening an update marks it as read; it leaves Unread when you close it".
33. [INBOX-13] Read the rows → grouped by day ("Today" …); each shows a title, type line ("Reminder · due 16:00", "Workflow · step 4 finished · 15:12", "Briefing · 07:30"), an unread dot and a "Mark as read" button.
34. [INBOX-15] Check the header → "Mark all as read" is a secondary (not filled) button, with a "NEW" tag.
35. [INBOX-13] Click "Mark as read" on one row → toast "Marked as read."; row leaves Unread; Unread chip and Updates tab counts drop by one.
36. [INBOX-17] Click a reminder update → side panel at /notifications/:id: "REMINDER", "Read" + "Marked as read when you opened it", "Delivered today at …", a "THE REMINDER" block with due time and status.
37. [INBOX-17] In that panel click "Mark reminder done" → toast "Reminder done"; status in the panel changes to Done and the button disappears.
38. [INBOX-17] Click "Open reminder" → reminder page /reminders/:id.
39. [INBOX-18] Open a briefing update → "Your morning briefing is ready" + "Open briefing" → Past briefings page /briefings/:id/occurrences/:oid; no wording like "Dedicated briefing result".
40. [INBOX-19] Open a workflow update (for example "Trip packing nudge") → workflow name + step update, a plain privacy note that the update doesn't show what the workflow read or wrote, one primary "View run" → Run history.
41. [INBOX-17] Close the panel with Escape → back to the list; the opened row is no longer in Unread.
42. [INBOX-16] Open a row's … menu → "Open", "Mark as read", and one by-type item (Mark reminder done / Open briefing / View run).
43. [INBOX-14] Click the "All" chip → read rows muted with the word "Read", unread rows still marked; grouped by day; "Load older" when there are more.
44. [INBOX-15] Click "Mark all as read" → "Marking… n of N" with the button disabled, then toast "All caught up. N updates marked as read." (no Undo); Unread shows "You're all caught up".
45. [INBOX-15] Look at the button again with 0 unread → disabled.
46. [INBOX-21] Visit /notifications/not-a-real-id → "We can't find this update"-style not-found panel with "Back to Updates" → /notifications.

## D. Tasks (/tasks)

47. [TASK-01] Open the Tasks tab → line "Work Aura is doing in the background. It keeps going when you close Aura."; chips "Running n", "Done", "Failed n" (Failed only when something failed); "More filters".
48. [TASK-01] With no chip pressed → list grouped "RUNNING · n", "FAILED · n", "DONE"; each row: type label (Research: / File: / Workflow: / Briefing: / Memory:), name, plain progress line ("Reading sources · step 3 of 5"), status pill, and % for running rows.
49. [TASK-01] Find a task waiting on approval → pill reads "Needs you" and the line says it is waiting for your OK in Needs you.
50. [TASK-01] Scroll to the bottom → "Showing 10 of N" + "Load 50 more" when there are more; click it → button shows "Loading…", rows append.
51. [TASK-02] Click "Running" → only Not started / Running / Needs you / Checking… rows; URL has ?status=running; click it again → back to the grouped view.
52. [TASK-02] Click "Done" → Done and Stopped rows only; on a chip with no rows → its own empty line (for example "No failed tasks").
53. [TASK-03] Click "More filters" → popover with "Started from" (Anywhere, Briefings, Files, Memory, Research, Workflows), "Last updated" From / To, hint "Leave a date empty to include everything.", "Clear all", "Show tasks".
54. [TASK-03] Set To earlier than From → inline error and "Show tasks" disabled.
55. [TASK-03] Pick "Research" and click "Show tasks" → panel closes, list filtered, the button shows a count badge, "Clear" appears beside it; Clear → full list.
56. [TASK-03] Filter to something with no results → "Nothing matches these filters" + "Clear filters".
57. [TASK-04] Open a row's … menu → items fit the task (for example Open research / Open file / Open workflow run or Go to Workflows / Review in Needs you / Stop task… / Try again); Escape closes it and focus returns to ….
58. [TASK-05] Click a running row → 400px drawer beside the list at /tasks/:id: type + start time, name, pill, "Step x of y", %, a "STEPS" list (Done / Now / Not yet), source button, "Stop task" and a hint about what stopping keeps.
59. [TASK-05] Click the source button (for example "Open research") → that source's page.
60. [TASK-06] Expand "Advanced" in the drawer → Task id, From (source type + id), raw status, attempts, times; copy an id → toast "Task id copied."
61. [TASK-07] Click "Stop task" → dialog "Stop this task?" naming the task, a "Kept" and a "Not made" list, buttons "Keep running" then "Stop task".
62. [TASK-07] Click "Keep running" (or Escape) → dialog closes, nothing changes, focus back on Stop.
63. [TASK-07] Open it again and click "Stop task" → "Stopping…", dialog closes, pill "Stopped", toast "Task stopped. …"; row moves to DONE.
64. [TASK-09] Open a failed task (if the demo has one) → "Couldn't finish: <reason>" plus next step; the primary button is the most likely fix; long reasons clamp with "Show full reason".
65. [TASK-08] Click "Try again" on a failed row → no confirm dialog; row turns Running; toast "Trying again." with "See task".
66. [TASK-05] Press Escape in the drawer → back to /tasks, focus on the row.
67. [TASK-13] Visit /tasks/not-a-real-id → "This task no longer exists" with a Back link to /tasks; no Retry button.
68. [TASK-15] On /today, find the tasks card → running summary; "See all tasks" → /tasks; a task in it → /tasks/:id.
69. [TASK-12] Sign out from the account menu, then visit /tasks → signed-out page (no New chat, no recent chats, no Inbox count) with a sign-in prompt; after signing in you return to /tasks.

## E. Settings › Connections (/integrations and /integrations/calendar)

70. [SET-02] Open Settings, click the "Connections" tab → URL /integrations; header "Settings", "How Aura looks, what it can read, and options for experts.", tabs Appearance · Connections · Advanced with Connections selected.
71. [CONN-01] Read the page → "Services Aura can read from. Aura never changes anything in them." and one Google Calendar card.
72. [CONN-01] Not connected (likely on the local stack) → card copy says Aura only reads and never changes events, with button "Connect Google Calendar".
73. [CONN-03] Click "Connect Google Calendar" → button busy "Opening Google…", then the Google sign-in page (stop there; cancel at Google if it opens).
74. [CONN-03] After cancelling at Google → back in Aura with banner "Calendar wasn't connected. Nothing changed." + "Try again".
75. [CONN-01] If connected → card "Connected", "N calendars · Aura can read, never change, your events.", button "Manage" → /integrations/calendar.
76. [CONN-02] Open the card's … menu → "Manage", "Reconnect", "Disconnect…" (red); Escape closes it, focus back on ….
77. [CONN-05] On /integrations/calendar → Settings tabs still shown; "Google Calendar" + "Connected" pill + "Aura can read, never change, your events. N of M calendars are shared with Aura."; buttons "Reconnect", "Disconnect"; no raw status words.
78. [CONN-10] Section "Calendars Aura can read" → checkboxes, "Refresh calendars", hint "New calendars stay off until you turn them on. You can leave them all off.", "Save selection".
79. [CONN-10] Untick a calendar and click "Save selection" → "Saving…", then "Saved" next to the button; no dialog.
80. [CONN-10] Click "Refresh calendars" → "Finding your calendars…", then the list reloads with your ticks kept.
81. [CONN-11] Section "Today's agenda" → date line "<weekday> <day> <month> · <city> time · read-only preview"; rows with "13:00–14:00"-style times, title, calendar; all-day rows; or "No events today".
82. [CONN-13] Section "Used by" → briefing names with schedule (paused demo briefings still listed) or "No briefings use this calendar"; a name → /briefings/:id.
83. [CONN-12] Expand "Advanced" → Google account, Permission, Connected, Last checked, Status code, Available actions, Connection ID (wraps).
84. [CONN-07] Click "Disconnect" → dialog "Disconnect Google Calendar?" listing what changes (Today's schedule empty, briefings skip the calendar, choices cleared) and "Nothing changes in Google Calendar. You can connect again any time."; buttons "Cancel" then "Disconnect" (danger).
85. [CONN-07] Click "Cancel" (or Escape) → dialog closes, focus back on Disconnect. Only confirm Disconnect if the owner agreed to reconnect afterwards.
86. [CONN-07] If confirmed → "Disconnecting…" with buttons locked, then toast "Calendar disconnected" and /integrations shows the not-connected card.
87. [CONN-05] Click the "Connections" back link → /integrations.

## F. Cross-cutting checks for this area

Phone width: set the browser window (or device toolbar) to **375px** wide.

88. [INBOX-01] On /approvals, /notifications, /tasks → no sideways scrolling of the page; the three tabs sit in a strip that scrolls sideways if it doesn't fit.
89. [INBOX-20] Top bar → menu, Aura, Inbox icon with the same badge, New chat; the menu opens the sidebar as a drawer that closes with Escape or tapping outside.
90. [INBOX-04] Tap a request → full-screen sheet with Back; status pill sits under the title; buttons at least 44px tall.
91. [INBOX-13] Updates rows → "Unread" shows as a pill; "Mark as read" moves into the … menu; "Mark all as read" is still visible in the header.
92. [TASK-14] Tap a task → full page with "← Tasks" (list hidden); rows on the list are cards with pill and bar left, action and … right; Stop is in the … sheet as "Stop task…".
93. [TASK-03] "More filters" at 375px → opens as a bottom sheet.
94. [CONN-05] /integrations/calendar at 375px → single narrow column, agenda and checklist fit, no sideways scroll; Disconnect dialog opens as a bottom sheet.

Light and dark: switch the theme in the account menu (Automatic / Light / Dark), repeat on each page.

95. [INBOX-02] Light and dark on Needs you → text readable everywhere, "Needs you" pill uses the warm warning colour, no white boxes in dark mode or dark boxes in light.
96. [INBOX-13] Light and dark on Updates → unread dot and muted read rows still clearly distinguishable; toast readable.
97. [TASK-01] Light and dark on Tasks → Running / Failed / Done / Stopped pills and progress bars readable; briefing rows use the blue info tile, not the warning colour.
98. [CONN-05] Light and dark on Connections → Connected pill, red Disconnect, dialog backdrop dimming all readable; focus rings visible in both.

Keyboard only: put the mouse away; use Tab, Shift+Tab, Enter, Space, arrow keys, Escape.

99. [INBOX-01] Tab from the top of /approvals → order: skip link (if any), sidebar, header, tabs, chips, list rows; every focused item shows a clear 2px ring.
100. [INBOX-01] With focus on a tab, press Left/Right arrows → focus moves between Needs you, Updates, Tasks; Enter/Space opens it.
101. [INBOX-04] Open a request with Enter, Tab to Approve, press Enter → toast appears and focus lands in the next request (or back on the list), never lost to the page top.
102. [INBOX-09] Open a row … menu with Enter, move with arrow keys, Escape closes it with focus back on ….
103. [TASK-07] From a task drawer, open "Stop task" → focus moves into the dialog and stays inside it while tabbing; Escape closes it and focus returns to Stop.
104. [CONN-07] Disconnect dialog → same: focus trapped inside, Escape cancels, focus back on Disconnect.
105. [CONN-10] Checklist → Space toggles a calendar; Tab reaches "Save selection" and "Refresh calendars".

Reduced motion: turn on "Reduce motion" (Windows: Settings › Accessibility › Visual effects › Animation effects off), reload.

106. [INBOX-04] Opening and closing request and update panels, toasts and the phone drawer → appear without sliding or bouncing; skeletons don't shimmer.
107. [TASK-05] Task drawer and progress bars → no animated sliding; progress still updates.

Screen reader: use Narrator (Ctrl+Win+Enter) or NVDA.

108. [INBOX-20] Focus the sidebar Inbox item → announced with the count, for example "Inbox, 2 waiting"; with none, no number is announced.
109. [INBOX-13] Move through Updates rows → each row announces "Unread" or "Read" in words, not only a dot.
110. [INBOX-08] Approve a request → the toast text is read out automatically.
111. [TASK-01] Reload /tasks → a "Loading …" message is announced while skeletons show; icon-only buttons (…, ×, copy) announce a name.
112. [CONN-10] Each calendar checkbox announces its calendar name and checked state; the Advanced disclosure announces expanded / collapsed.

## G. Forced states

Some of these you can force yourself (DevTools › Network › Offline, or a second tab). A step marked *(setup)* needs a developer to fake the server state or provide a second account. Skip it if that isn't possible and write "not reproducible".

113. [INBOX-07] Open a waiting request, turn DevTools Offline on, click Approve → buttons show "Saving…" and lock, then the notice "Nothing has happened yet. The request is still waiting." + "Try again". The request stays in Waiting.
114. [INBOX-07] Turn Offline off and click "Try again" → the decision is sent again and you get the normal Approved toast (INBOX-08).
115. [INBOX-07] Open the same waiting request in two tabs. Decide it in tab 2, then click Approve in tab 1 → a "Changed elsewhere" notice with "Refresh". Click Refresh → the panel reloads and shows the request as decided, read-only.
116. [INBOX-07] *(setup)* Make the server accept the decision but never answer → notice "Refresh to check before deciding again"; Approve and Decline are hidden until you click Refresh.
117. [INBOX-07] Click "Dismiss" on any of these notices → the notice hides; the request is unchanged.
118. [INBOX-07] Open a waiting request, sign out in a second tab, then click Approve in the first → "You've been signed out. Sign in again to decide. Nothing has happened yet." + "Sign in again". Sign in → you are back on the same /approvals/:id.
119. [INBOX-07] *(setup)* Signed in as a non-owner test account, decide a request → "You can't decide on this request. Only the owner can approve or decline. Nothing has happened yet." with no button.
120. [TASK-10] Open a running task's drawer (/tasks/:id) and turn DevTools Offline on → banner "Live updates are paused" (or "Reconnecting…" while it retries). The page doesn't go blank and the last numbers stay.
121. [TASK-10] Turn Offline off → "Catching up" shows briefly, then the banner clears by itself and a "Live" pill shows. No click needed.
122. [TASK-10] With the drawer open, sign out in a second tab → banner "Sign in for live updates".
123. [TASK-11] *(setup)* Open a task whose source was deleted → a plain line explaining the source was deleted; no source button and no internal codes.
124. [TASK-11] Open a task that came from a workflow step with no page of its own (if the demo has one) → plain explanation + "Go to Workflows" link → /workflows.
125. [TASK-11] *(setup)* Open a task with an unknown source type → a plain "unknown source" explanation, no jargon or raw type names (they may appear only under Advanced).
126. [CONN-04] *(setup: needs a test Google account and the owner's OK)* Connect Google Calendar and finish at Google → back on /integrations/calendar with banner "Calendar connected. Pick the calendars Aura can read." and focus on the calendar checklist.
127. [CONN-04] Click Dismiss on that banner → it goes away and does not return on reload.
128. [CONN-06] *(setup)* Calendar status reauthorization_required → /integrations/calendar shows the text-only banner "Aura lost access to your calendar. Briefings skip it until you reconnect. Your selection is kept.", one primary "Reconnect" in the panel (only one on the screen), your selection read-only and the agenda paused. Advanced shows "reauthorization_required · reads disabled".
129. [CONN-06] Click "Reconnect" → same as Connect (CONN-03): "Opening Google…", then Google sign-in. As a non-owner, the page tells you to ask the owner instead.
130. [CONN-08] *(setup)* Calendar status revocation_uncertain → "Checking that Google removed access…", then "Access is off while we confirm the disconnect" + "Try again"; Try again retries the disconnect.
131. [CONN-09] *(setup)* Calendar status unavailable → "Google isn't responding. Your calendar choices are kept." with "Try again" disabled and "You can try again in a minute"; it turns on after the wait. The checklist hint reads "Your selection is kept. You can change it again when Google responds."
132. [CONN-09] *(setup)* Calendar status disabled → "Calendar is turned off for this account"; as a non-owner → "Contact your administrator for calendar access".

## Not testable by hand

Still needing a second account or a broken backend, with no numbered step: the INBOX-01/02/13 403 pages ("You can't see this inbox") and every list-level "… are unavailable" + Try again error. Ask a developer to simulate them.
