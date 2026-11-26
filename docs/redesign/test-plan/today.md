# Today: Phase 2 browser test checklist

Area: Today (`/today`), coverage rows TODAY-01 to TODAY-15. Design sources: [`../coverage.md`](../coverage.md), [`../design-summary.md`](../design-summary.md), boards `canvas/aura/Today*.dc.html` and `canvas/aura/W2Today*.dc.html`.

**Before you start**
- Open http://aura.localhost:4200/today, signed in as the owner, on the local stack with demo data loaded.
- The demo data is not the same as the canvas examples. Check the **copy pattern, layout and destination**, not the canvas example names. For example, a workflow approval from "Weekly order check" or "Trip packing nudge" stands in for the canvas's "Friday wrap-up".
- **Forcing states:** "Go offline" = browser DevTools › Network › Offline (or turn off Wi-Fi). "Slow load" = DevTools › Network › Slow 3G. A step marked *(setup)* needs a developer to stop a service or fake a response. Skip it if that isn't possible and write "not reproducible".
- Mark each check **Pass**, **Fail** (add a screenshot and what you saw), or **Skip** (say why).

## TODAY-01 · Page shell

1. [TODAY-01] Open /today → header shows the date ("Thursday 26 November" format), a greeting ("Good morning/afternoon/evening") and one summary line ("N things need you (… approvals and … memory suggestion), N events left today.").
2. [TODAY-01] Look at the page order → ask box, then Needs you, Reminders (with the Later line), Pick up where you left off, Schedule, Morning briefing, Running now (shown only when something runs).
3. [TODAY-01] Count the filled (accent) buttons in the content → only **Ask** is primary. It is disabled while the box is empty. Approve and the others are secondary.
4. [TODAY-01] Look at the sidebar Inbox badge → the number counts approvals only (memory suggestions and updates are not included).
5. [TODAY-01] Reload with Slow 3G → the greeting and ask box show at once, and each section shows a skeleton shaped like its content. After about 8 s a slow section adds "Still loading…".
6. [TODAY-01] *(setup)* Make one source fail (e.g. approvals) → only that card shows "We couldn't load what needs you" / "Nothing was approved or declined." + **Try again**. The other sections load normally and there is no full-page error.
7. [TODAY-01] Click **Try again** in the failed card → only that section reloads, in place.
8. [TODAY-01] With more than 5 items in a section → 5 rows show, then "Showing 5 of N" + **Open inbox** (or the section's own "See all" link).
9. [TODAY-01] Click **Open inbox** → goes to Inbox › Needs you (/approvals).
10. [TODAY-01] Click **All reminders** → goes to /reminders. Go back and click **All chats** → /conversation. Go back and click **See all tasks** (if shown) → /tasks.
11. [TODAY-01] *(setup)* Empty account (nothing due, nothing waiting, nothing running) → summary "Nothing needs you today." and a card "You're all caught up" with "Nothing needs you, no reminders are due and nothing is running…" and 4 chips: Plan my week, Set a reminder, Start research, Add a file.
12. [TODAY-01] All-caught-up: click **Plan my week** → the ask box fills with "Help me plan my week" and focus moves into it.
13. [TODAY-01] All-caught-up: click **Set a reminder** → /reminders with the new-reminder box focused. Go back and click **Start research** → Research turns on in the ask box. Go back and click **Add a file** → Library › Files upload.
14. [TODAY-01] All-caught-up: the Reminders line reads "Nothing due today. Next: <day, time> · <title>", and Pick up where you left off still shows recent cards.

## TODAY-02 · Ask box

15. [TODAY-02] Click into the empty box → placeholder "Ask Aura anything, or start research…" and **Ask** is disabled.
16. [TODAY-02] Type a question → Ask becomes enabled. Shift+Enter adds a line and does not send.
17. [TODAY-02] Paste a very long question → the box grows to 4 lines, then scrolls inside. No text is cut off.
18. [TODAY-02] Press Enter (or click Ask) → a short toast "Starting your chat…" may show, then a new chat opens (/conversation/:id) with the question already sent and the reply streaming.
19. [TODAY-02] Back on Today, click **Research** → the toggle shows "Research on", the button reads **Start research** and the hint "Standard research: about 5 minutes, around 10 sources. Pick Quick or Deep in Library › Research." appears.
20. [TODAY-02] Type a question and click **Start research** → the research progress page opens (/research/:id).
21. [TODAY-02] Click the paperclip and pick a small file → the file shows as a chip under the question.
22. [TODAY-02] Remove the chip → the chip disappears and nothing is uploaded (Library › Files does not list it).
23. [TODAY-02] Type a question, go offline → "You're offline. Your question will stay here until you're back." and Ask is disabled. The draft stays.
24. [TODAY-02] *(setup)* Server refuses the send → stays on Today with the draft kept: "We couldn't start the chat" / "Your question is still here. Check your connection and try again." + **Try again**.

## TODAY-03 · Needs you (approvals)

25. [TODAY-03] Look at a workflow approval card (e.g. from "Weekly order check") → question title, one line of what it wants + "expires in …", buttons **Approve**, **Decline** (both secondary) and the link **See what it will do**.
26. [TODAY-03] Click **Approve** → the card expands inline: "If you approve, Aura will:" + a short list of what happens, then **Yes, approve** (the only primary), **Cancel** and **Open in Inbox**. Nothing is sent yet.
27. [TODAY-03] Click **Cancel** → the card returns to normal and nothing is decided.
28. [TODAY-03] Approve again, then **Yes, approve** → the button reads "Approving…" and the buttons lock. Then the card leaves and a toast reads "Approved. "<name>" will continue." + **View**. There is no Undo.
29. [TODAY-03] Click **View** in the toast → opens that request in Inbox › Needs you (/approvals/:id).
30. [TODAY-03] On another approval, click **Decline** → it is sent at once with no reason field. The card leaves and the toast reads "Declined. …" + **View**.
31. [TODAY-03] Click **See what it will do** → Inbox › Needs you detail (/approvals/:id) for that request.
32. [TODAY-03] Open the same approval in a second tab and decide it there, then decide it on Today → "This request changed somewhere else" / "We refreshed it. Look at it again before deciding." + See what it will do.
33. [TODAY-03] *(setup)* Unknown outcome → "We're not sure your decision went through" / "Check again before deciding, so it isn't sent twice." + **Check again** + Open in Inbox. Approve and Decline are hidden.
34. [TODAY-03] *(setup)* Expired request → "Expired" pill, "Expired at HH:MM · nothing was done", **Dismiss** + Open in Inbox. Dismiss removes the card.
35. [TODAY-03] Decide every approval and clear every update → compact "Nothing needs you" / "When Aura needs a yes or no, it shows up here." The rest of Today is unchanged.
36. [TODAY-03] With more than 5 items → order is soonest-expiring first, then memory suggestions, then updates. "Showing 5 of N" + **Open inbox** → /approvals.
37. [TODAY-03] *(setup)* Not the owner → Approve/Decline are hidden (not greyed out) and the card reads "Only the owner can decide this." + See what it will do.

## TODAY-04 · Updates inside Needs you

38. [TODAY-04] Below the decisions, find the "UPDATES · N UNREAD" group → it is visually lighter than the decision cards. Each row has a title, a type + "delivered HH:MM" line, and **Mark as read**.
39. [TODAY-04] Click an update title → Inbox › Updates detail (/notifications/:id).
40. [TODAY-04] Click **Mark as read** → the row leaves, the count drops by one, and the toast reads "Marked as read." + **Open updates**. There is no Undo.
41. [TODAY-04] Click **Open updates** in the toast → /notifications, and the item there is read too.
42. [TODAY-04] *(setup)* Updates fail to load → "We couldn't load your unread updates" / "Your reminders and briefings still arrive." + Try again. The decisions above still show.
43. [TODAY-04] Go offline and click Mark as read → inline "Couldn't mark as read. Try again." on that row, and the row stays.

## TODAY-05 · Memory suggestion

44. [TODAY-05] Find the card "Remember "<fact>"?" → "Aura noticed this in "<chat title>"" with **Remember** and **Don't remember**.
45. [TODAY-05] Click the chat title → that chat opens (/conversation/:id).
46. [TODAY-05] Click **Remember** → the card leaves and the toast reads "Aura will remember "<fact>"." + **Undo**.
47. [TODAY-05] Click **Undo** within 5 s → the card comes back exactly as it was.
48. [TODAY-05] Click **Don't remember** → the toast reads "Got it. Aura won't remember this." + Undo. Undo brings the card back.
49. [TODAY-05] A long suggestion is clamped to 2 lines. Hover it → the full text shows in a tooltip with curly quotes.
50. [TODAY-05] Go offline and click Remember → "We couldn't save your choice. Nothing changed. Try again." and the card stays.

## TODAY-06 · Reminders due today

51. [TODAY-06] Look at Reminders → overdue first (with a "Due now" pill, "Due now · was HH:MM"), then by time. Each row has a checkbox, title, time line and **Snooze**. A repeating row reads "Today HH:MM · Repeats every <day>".
52. [TODAY-06] Click a one-off reminder's title → /reminders/:id. Go back and click a repeating reminder's title → /reminders/series/:id.
53. [TODAY-06] Tick a one-off reminder → it is struck through for 5 s, then leaves. The toast reads "Done: "<title>"." + **Undo**.
54. [TODAY-06] Tick another one and click **Undo** within 5 s → the row is unticked and stays. Reloading the page shows it still due.
55. [TODAY-06] Tick a repeating reminder → toast "Done for today. Next: <day date>, HH:MM." + Undo.
56. [TODAY-06] Change a reminder in /reminders in a second tab, then tick it on Today → "This reminder changed somewhere else. Refresh to see the latest, then try again." + **Refresh**. Refresh reloads that row in place.
57. [TODAY-06] With more than 5 due → 5 rows, then "N more due today · All reminders". Long titles end in "…" with the full title in a tooltip.
58. [TODAY-06] *(setup)* Load fails → "We couldn't load your reminders" / "They are safe and will still go off on time." + Try again.
59. [TODAY-06] *(setup)* Nothing due → "Nothing due today" / "Your next reminder will show up here." + **Add a reminder** → /reminders with the new box focused.

## TODAY-07 · Snooze menu

60. [TODAY-07] Click **Snooze** on a due reminder → a popover titled "Snooze "<title>"" with "SNOOZE UNTIL" + NEW tag: In 1 hour (time), Tonight (20:00), Tomorrow morning (<day> 09:00).
61. [TODAY-07] Press Esc → the menu closes and focus returns to that Snooze button. Open it again and click outside → it closes the same way.
62. [TODAY-07] Pick **Tonight** → the button briefly reads "Snoozing…", then the toast "Snoozed until 20:00 tonight." + Undo. The row stays in Reminders as "Today 20:00 · Snoozed, was HH:MM", sorted by time.
63. [TODAY-07] Click **Undo** → the old time comes back and the row returns to its old place.
64. [TODAY-07] Pick **Tomorrow morning** → toast "Snoozed until tomorrow, 09:00." The row leaves Reminders and the Later count goes up by one ("Later this week: N more").
65. [TODAY-07] Go offline and pick an option → "Couldn't snooze. It is still due at HH:MM." + **Try again**. Back online, Try again retries the same option without reopening the menu.

## TODAY-08 · Later

66. [TODAY-08] Find "Later this week: N more" + **Show** → Show is a button. A screen reader announces it as collapsed.
67. [TODAY-08] Click **Show** → expands in place (the URL does not change): "LATER THIS WEEK", rows with "<Day DD Mon>, HH:MM" (and "· Repeats …"), then **Hide** + **View schedule**.
68. [TODAY-08] Later rows have a checkbox but no Snooze. Tick one → toast "Done: …" + Undo.
69. [TODAY-08] Click a Later title → /reminders/:id (or /reminders/series/:id). Click **View schedule** → /reminders.
70. [TODAY-08] Click **Hide** → collapses back to the one line.
71. [TODAY-08] With more than 5 upcoming → 5 rows + "N more this week · View schedule". *(setup)* None upcoming → "Nothing else this week." + Add a reminder. Load fails → "We couldn't load upcoming reminders." + Try again.

## TODAY-09 · Pick up where you left off

72. [TODAY-09] Look at the section → up to 4 cards, newest first. Each card has a title and a status in words: "Chat · ready to continue · <when>", "Research · finished, N sources", "Answering", "Needs you" or "Stopped".
73. [TODAY-09] Click a chat card → /conversation/:id. Go back and click a research card → /research/:id.
74. [TODAY-09] A long title stays on one line with "…". Hover it → the tooltip shows the full title.
75. [TODAY-09] Click **All chats** → /conversation.
76. [TODAY-09] *(setup)* No chats → "Start a chat" / "Ask Aura anything. Your recent chats and research show up here." + **New chat**. Load fails → "We couldn't load your recent chats" / "Your chats are safe. You can still open them from Chats." + Try again.

## TODAY-10 · Schedule

77. [TODAY-10] Calendar not connected (likely on the demo stack) → "Not connected" pill, "See your day here" / "Connect your Google Calendar to see events next to your reminders. Aura only reads it." + **Connect calendar** → /integrations/calendar.
78. [TODAY-10] *(setup: calendar connected)* → "Connected" pill, "<Thu DD Mon> · <zone> time", an ALL DAY group first, then TIMED. Overlaps are named in words in the warning colour ("Overlaps with "<event>" (same time)").
79. [TODAY-10] *(setup)* More than 6 events → "Show N more" expands in place. An event in another zone shows its original time underneath.
80. [TODAY-10] Click **Open calendar settings** → /integrations/calendar.
81. [TODAY-10] Go offline with a calendar connected → "Offline" pill, "You're offline. Your calendar will update when you're back." + Try again. Try again reloads only this card.
82. [TODAY-10] *(setup)* Check each remaining state's copy against W2TodayStatesSchedule: Loading/Connecting/Reconnecting (last events dimmed), Nothing today ("Enjoy the free time."), Sign in again, Busy, Not up to date + Refresh, Some missing, Unavailable, Disconnecting (no retry), Turned off (no action), No access + Open calendar settings.

## TODAY-11 · Morning briefing

83. [TODAY-11] Demo briefings are paused → the card has a "Morning briefing" title + NEW tag, with no "Didn't arrive" pill and no error tone. No paused state is drawn, so write down the exact copy shown.
84. [TODAY-11] *(setup)* No briefing → "Get a short summary of your day every morning: calendar, reminders and the files you pick." + **Set up a briefing** → /briefings/new.
85. [TODAY-11] *(setup)* Delivered → "Your HH:MM briefing was ready this morning: …" (2-line clamp, sources limited to calendar, reminders and files, no weather) + **Read today's briefing** → /briefings/:id/occurrences/:oid.
86. [TODAY-11] *(setup)* Set up, not delivered → "Your first briefing arrives tomorrow at HH:MM." + **Change briefing** → /briefings/:id.
87. [TODAY-11] *(setup)* Failed → "Didn't arrive" pill + reason + **See what happened** → the failed edition with the reason and Try again.

## TODAY-12 · Running now

88. [TODAY-12] Nothing running → the card is hidden (no empty card).
89. [TODAY-12] Start a research from the ask box and come back → "Running now" lists "Research: "<question>"" with "Step N of M". See all tasks → /tasks.
90. [TODAY-12] Click the research row → /research/:id. A workflow or other task row → /tasks/:id. A task waiting on approval shows "Needs you".
91. [TODAY-12] More than 3 tasks → 3 rows + "N more running" + See all tasks. Long titles have a tooltip with curly quotes.
92. [TODAY-12] When a task finishes → "Done" pill + **Open report** → /research/:id. A failed task → "Failed" pill + reason + **See why** → /tasks/:id. Both rows stay for about 1 hour.

## TODAY-13 · Live updates strip

93. [TODAY-13] Go offline for under 5 s, then come back → no strip appears.
94. [TODAY-13] Go offline for more than 5 s → one strip at the top of the page: "You're offline. Today shows what was loaded at HH:MM." Ask, Approve, Decline, tick and Snooze are disabled with that reason. The strip appears only once, not per section.
95. [TODAY-13] *(setup: live connection dropped while online)* → "Reconnecting… New requests may take a moment to show.", then "Live updates are paused. Today won't refresh by itself." + **Retry live updates**.
96. [TODAY-13] Click **Retry live updates** (or come back online) → reconnects in place with no page reload. The strip goes and the toast reads "Back online. Today is up to date." The toast only shows if the strip was visible.

## TODAY-14 · Signed out

97. [TODAY-14] Sign out from the account menu, then open /today → the shared sign-in page with no sidebar (cold visit, W2ConnSignIn).
98. [TODAY-14] *(setup: session expires while on /today)* → "Your session ended" / "Sign in again to see your Today. Nothing was changed." + **Sign in again** (the only primary) + "You'll come back to this page after signing in."
99. [TODAY-14] On that page, check the sidebar → no New chat, no recent chats, no Inbox count, and the account shows "Not signed in". At 375px the top bar has no Inbox and no New chat icons.
100. [TODAY-14] Click **Sign in again** → Authentik sign-in. After signing in you see "Signed in · Taking you back to Today…", then /today loads normally.
101. [TODAY-14] First load with Slow 3G → "Checking your session…" / "This only takes a moment." in place of the content. *(setup)* Sign-in page can't open → "We couldn't open the sign-in page" / "Check your connection and try again." + Try again.

## TODAY-15 · Today not available

102. [TODAY-15] *(setup: signed in, workspace refuses access)* → "Today isn't available right now" / "You're signed in, but Aura couldn't open your private space. You don't need to sign in again." There is no Try again and no sign-in button.
103. [TODAY-15] Click **Open settings** → /settings. Go back and click **Start a new chat instead** → new chat.
104. [TODAY-15] Click **Advanced** → expands in place with the technical reason ("… refused access (403). This is not something a retry fixes …").

## Cross-cutting checks

**Phone width (375px)**: DevTools device toolbar, 375 × 812.
105. [TODAY-01] Scroll the whole page → no sideways scroll. Sections are one column and long titles end in "…".
106. [TODAY-01] The top bar shows menu, Aura, Inbox (with badge) and + New chat. The menu opens the sidebar as a drawer. Esc or tapping the scrim closes it and focus returns to the menu button.
107. [TODAY-06] Checkboxes, Snooze and small buttons are easy to tap (about 44px hit area). Tick and Undo work by tap.
108. [TODAY-07] Snooze on phone → a bottom sheet with the 3 options + **Cancel**. Cancel closes it and focus returns to Snooze.
109. [TODAY-02] Ask box at 375px → the Research toggle, paperclip and Ask fit without overflow, and a long question still grows to 4 lines.
110. [TODAY-10] Schedule at 375px → long event titles wrap or ellipsize, and the time column stays aligned.

**Light and dark**: switch the theme in the account menu (Automatic / Light / Dark), then also try Automatic with the OS theme flipped.
111. [TODAY-01] Dark → backgrounds, cards, borders and text all switch, with no white boxes or unreadable grey text left.
112. [TODAY-03] In both themes, the warning colour (Needs you, overlap), the danger colour (Failed, Didn't arrive), the success colour (Done) and the info colour (NEW, Running) pills are readable on their backgrounds.
113. [TODAY-01] Toasts, the Snooze popover and skeletons follow the theme. The focus ring is visible blue in light and light-blue in dark.
114. [TODAY-14] The signed-out and no-access pages (TODAY-14/15) look right in dark too.

**Keyboard only**: put the mouse away and start from the address bar.
115. [TODAY-01] Tab through the page → order follows the screen: sidebar, ask box, Research, paperclip, Ask, then each section top to bottom. Every stop has a visible 2px focus ring.
116. [TODAY-02] In the ask box, type and press Enter → sends. Shift+Enter → new line.
117. [TODAY-03] Approve → Yes, approve using only Tab and Enter. After the card leaves, focus lands on a sensible next item (not the top of the page).
118. [TODAY-06] Space ticks a focused reminder checkbox. The toast's Undo is reachable by keyboard.
119. [TODAY-07] Enter on Snooze opens the menu. Arrow keys move between options, Enter picks, and Esc closes and puts focus back on Snooze.
120. [TODAY-08] Enter/Space on Show expands Later. Focus stays on the button, which now reads Hide.
121. [TODAY-01] Phone drawer by keyboard: open it, Tab stays inside the drawer, and Esc closes it.

**Reduced motion**: turn on Windows Settings › Accessibility › Visual effects › Animation effects off, or DevTools › Rendering › prefers-reduced-motion.
122. [TODAY-01] Skeletons don't shimmer or pulse. The popover, toasts and drawer appear without sliding.
123. [TODAY-06] The ticked row still shows struck through and then leaves, with no animated slide.

**Screen reader**: Windows Narrator (Ctrl+Win+Enter) or NVDA.
124. [TODAY-01] The page title is announced as "Today", sections are headings, and the first load announces "Loading your Today" once.
125. [TODAY-02] The ask box has a label ("Ask Aura anything…"), the Research toggle reads as on/off, and the paperclip reads as "Attach a file" (not "button").
126. [TODAY-03] Toasts ("Approved…", "Done: …", "Snoozed until …") are announced without moving focus.
127. [TODAY-06] Each checkbox is announced with the reminder title (e.g. "Mark … done"). Snooze is announced with the reminder it belongs to.
128. [TODAY-08] Show/Hide announces collapsed/expanded.
129. [TODAY-12] Status pills (Needs you, Failed, Done, Running, Step N of M) are read as words, not only as colour.
