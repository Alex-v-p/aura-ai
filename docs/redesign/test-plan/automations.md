# Phase 2 browser checks: Automations (Reminders, Briefings, Workflows)

Open **http://aura.localhost:4200**, signed in as the owner, on a desktop window (wider than 760px) unless a step says otherwise. Demo data is fictional. The canvas uses example names ("Water the plants", "Morning briefing", "Friday wrap-up"). The local stack has other names, so check that the *pattern* of the copy matches and use the demo item on screen:

- **Reminders:** one-off ones like "Count flour and butter before the Thursday order", "Book the Salt House for the coast trip" and "Renew the farmers market stall permit". Repeating ones: "Water the sourdough starter and note its rise" (every day), "Send the Tuesday and Friday cafe delivery list" and "Review last month's bakery numbers" (monthly).
- **Briefings:** "Morning bakery briefing" (07:30, Lantern Row planner) and "Evening wind-down briefing" (18:45, Reading companion). Both are **paused** and already have past briefings.
- **Workflows:** "Weekly order check" (Send me an update, then Ask me first) and "Trip packing nudge" (Wait until, then Send me an update). Both are saved drafts that have never run.

Each line says what to do → what you should see. `[ID]` is the row in `docs/redesign/coverage.md`. Write Pass, Fail, Blocked or Skipped next to each number. A step marked *(if reachable)* needs a state that the demo stack may not have: mark it Skipped if you cannot reach it. "Go offline" means Chrome DevTools › Network › Offline; switch it back to No throttling afterwards. Run the delete and stop steps last in each section, and ask the developer to re-seed the demo data when you finish.

## A. Reminders › Upcoming and History (/reminders)

1. [REM-01] Click Automations in the sidebar → title "Automations", subtitle "Things Aura does for you on its own.", tabs Reminders · Briefings · Workflows with Reminders selected, and "+ New reminder" at the top right.
2. [REM-01] Look under the tabs → chips "Upcoming" (with a count) and "History", plus the line "Times are in your timezone (…)".
3. [REM-01] Read the list → rows are grouped under headings such as "Today · <weekday date>", "Tomorrow · …", "Next week" and "Later", and one-off and repeating rows are mixed by time.
4. [REM-01] Find "Water the sourdough starter and note its rise" → it has a repeat icon and "Every day", and no checkbox.
5. [REM-01] Find a one-off reminder whose time has passed *(if reachable)* → it has a "Due" pill and "… hours ago".
6. [REM-01] Tick the checkbox on "Renew the farmers market stall permit" → the row leaves Upcoming and the toast reads "Marked done. Moved to History. Undo".
7. [REM-01] Click Undo in that toast → the row comes back under its day.
8. [REM-01] Hover a long title that ends in "…" → the title stays on one line and a tooltip shows the full text.
9. [REM-01] If the list goes further than the page *(if reachable)* → "Showing reminders up to <date>" and "Load more upcoming" appear, and clicking it adds rows under their days.
10. [REM-01] Throttle to Slow 3G and reload → day-grouped row skeletons appear, the title, tabs and "+ New reminder" stay usable, and "Still loading…" appears after 8 seconds.
11. [REM-01] On an account with no reminders *(if reachable)* → "No reminders yet", "Aura can nudge you at the right time, once or on a schedule.", chip "Try: Call the landlord on Friday at 09:00" and button "New reminder".
12. [REM-01] Click that example chip *(if reachable)* → the composer opens filled with "Call the landlord" for Fri 09:00.
13. [REM-01] Click the Briefings tab, then Workflows, then Reminders → the URLs are /briefings, /workflows and /reminders, and the header stays in place.
14. [REM-02] Click the History chip → "Done and deleted reminders, newest first. Open one to see the details." Rows read "Done <day time> · was due <time>" with Done or Deleted pills, and repeating ones carry "Repeating".
15. [REM-02] Click a Done row → a read-only drawer opens with no Edit, Snooze or Delete buttons.
16. [REM-02] With more than 50 history rows *(if reachable)* → "Showing 50 of N" and "Load older history" appear, and clicking it adds the next 50.
17. [REM-02] Go offline, then click "Load older history" *(if reachable)* → "More reminders could not be loaded" and "Try again".
18. [REM-02] On an account with an empty history *(if reachable)* → "Nothing here yet" and "Done and deleted reminders show up here."
19. [REM-02] Click the Upcoming chip → you are back on the agenda.

## B. New reminder composer

20. [REM-03] Click "+ New reminder" → a panel opens at the top of the list with "New reminder", a box "What should Aura remind you about?", counter "0 / 2,000", Date, Time, Repeat "Doesn't repeat", Advanced, "You'll get it in Updates and on Today.", Cancel and "Save reminder".
21. [REM-03] Type "Pick up the rye flour order from the mill", set next Friday at 09:00 and click "Save reminder" → the panel closes, the toast reads "Reminder set for Fri 09:00. Undo" and the row appears under its day.
22. [REM-03] Click Undo in that toast → the row disappears and the toast reads "Removed".
23. [REM-03] Open the composer, type a few words and press Escape → an inline "Discard this reminder?" appears with "Keep editing" and "Discard".
24. [REM-03] Click "Keep editing", then Escape again and "Discard" → first your text is kept, then the panel closes.
25. [REM-03] Open the composer without typing and press Escape → it closes at once without asking.
26. [REM-03] Set a date and time in the past and save → "Pick a time in the future. This one was yesterday." (or similar) appears under Time, and nothing is saved.
27. [REM-03] Paste more than 2,000 characters → the box grows and then scrolls, the counter goes over, and "Keep it under 2,000 characters. It's N now." blocks saving.
28. [REM-03] Type a reminder, go offline and click "Save reminder" → "We couldn't save your reminder", "Your text is still here. Aura makes sure it never gets saved twice." and "Try again". The text stays in the box.
29. [REM-03] Go back online and click "Try again" → it saves once; check that the list has only one row for it.
30. [REM-04] Set Repeat to "Every week" → "Every [N] weeks", Mo–Su day toggles, and Ends (Never / On a date / After N times) appear, with a summary line such as "Every week on Saturday at 10:00, starting …".
31. [REM-04] Untick every day and save → an error under the day toggles asks you to pick a day.
32. [REM-04] Set Ends "On a date" to before the start, then "After 0 times" → each gives its own error under the field.
33. [REM-04] Try "Every day", "On certain weekdays" and "Every month" → each shows only its own fields (Every month asks for the day of the month), and the summary line updates.
34. [REM-04] Set Repeat back to "Doesn't repeat" → the extra fields disappear.
35. [REM-04] Save "Wipe down the proofing shelves", every week on Saturday → the row has the repeat icon and the toast names the time.
36. [REM-03] Open Advanced in the composer → a Timezone select ("<zone> (this device)" and others) with "Only change this if the reminder belongs to another place."
37. [REM-05] Click Save and go offline straight away *(if reachable)* → "Checking that your reminder saved…", then either "Checked: your reminder was saved" or "We're not sure your reminder saved" with "Try again". The button always reads "Save reminder".
38. [REM-05] Click "Try again" after the "not sure" message *(if reachable)* → there is never a second copy of the reminder in the list.

## C. Reminder drawer, edit, snooze, delete and row menus

39. [REM-06] Click "Book the Salt House for the coast trip" → a drawer opens on the right and the URL becomes /reminders/<id>.
40. [REM-06] Read the drawer → label "REMINDER", the full message (long text wraps and is not cut), a "Coming up" or "Due" status, When, "Repeats: Doesn't repeat", Added, buttons Mark done / Edit / Snooze / Delete reminder, and Advanced closed.
41. [REM-06] Press Escape (then reopen and click ×) → the drawer closes, the URL is /reminders and focus is back on that row.
42. [REM-06] Copy the drawer URL into a new tab → the same drawer opens over the list.
43. [REM-06] Throttle to Slow 3G and open a reminder → a "Loading reminder…" skeleton, then the details.
44. [REM-06] Click "Mark done" in the drawer → the drawer closes, the row moves to History, the toast offers Undo and focus moves to the next row.
45. [REM-07] Open "Count flour and butter before the Thursday order" and click Edit → "EDIT REMINDER" (NEW) with Message and counter, Date, Time, Advanced, "To make it repeat, delete it and create a repeating reminder.", "Discard changes" and "Save".
46. [REM-07] Change the time by 30 minutes → the line "Aura will remind you on <day> at <new time> (was <old time>)." updates.
47. [REM-07] Click Save → you are back in the drawer with the new time and the toast reads "Reminder updated for <day> <time>."
48. [REM-07] Edit, empty the message and click Save → an error says the message is needed, and nothing is saved.
49. [REM-07] Edit without changing anything and click "Discard changes" → you are back in the drawer without a question. Change the text and discard → it asks first.
50. [REM-07] Open the same reminder in two tabs, save an edit in tab 1, then save in tab 2 → a "changed somewhere else" banner with Refresh appears in tab 2, and your edits stay in the form.
51. [REM-08] Click Snooze in the drawer → options In 1 hour (shows the time), Tonight (20:00), Tomorrow morning (<day> 09:00) and "Pick a date and time…".
52. [REM-08] Choose "In 1 hour" → the row shows "Snoozing…", then moves to its new time with "snoozed from …", and the toast reads "Snoozed until <time>. Undo".
53. [REM-08] Choose "Pick a date and time…" → a small date and time picker. Pick a time and the row moves there.
54. [REM-08] Go offline and snooze → the toast reads "Couldn't snooze "<title>". Nothing changed." with "Try again".
55. [REM-09] In the drawer click "Delete reminder" → a dialog "Delete this reminder?" with the message quoted (clamped to 2 lines), "Aura won't remind you about it. It moves to History, where you can still read it. You can't undo this.", and "Keep it" plus a red "Delete reminder".
56. [REM-09] Click "Keep it" (and separately press Escape) → you are back in the drawer and nothing changed.
57. [REM-09] Go offline and click "Delete reminder" → "Working…", then an error that it could not be deleted (or "not sure it was deleted" with "Check again").
58. [REM-09] Back online, click "Delete reminder" → the drawer closes, the toast reads "Reminder deleted. You can still find it in History." and History shows a Deleted row.
59. [REM-10] Open the … menu on a one-off row → Mark done, Edit (NEW), Snooze (NEW) with a submenu "SNOOZE UNTIL", and "Delete reminder…".
60. [REM-10] Choose Edit, then reopen the menu and choose "Delete reminder…" → Edit opens the drawer in edit mode, and "Delete reminder…" opens the delete dialog.
61. [REM-11] Open the … menu on "Water the sourdough starter and note its rise" → Skip next (with its time), Pause, Edit repeat, Open reminder page and "Stop repeating…".
62. [REM-11] Choose Pause → the toast reads "Paused. No reminders until you resume. Undo", and the row moves to the Paused group with a "Paused" pill and "no reminders until you resume".
63. [REM-11] Open the … menu on the paused row → Resume, Edit repeat, Open reminder page and "Stop repeating…", with no Skip next and the note "Skip next comes back once it's resumed."
64. [REM-11] Choose Resume → the toast reads "Resumed" and the row goes back under its day.
65. [REM-11] Choose "Edit repeat", then on another row "Open reminder page" → the first opens the repeating reminder page with the Edit repeat dialog open, the second opens that page.
66. [REM-20] In a one-off drawer open Advanced → Timezone with Change, Version, Reminder ID (monospace, wraps with no sideways scroll), and the note ""Check if it saved" shows up here only when Aura isn't sure a change went through."
67. [REM-20] Click Change next to Timezone and pick another zone → it saves and the toast reads "Timezone updated".

## D. Repeating reminder page (/reminders/series/:seriesId)

68. [REM-12] Click "Send the Tuesday and Friday cafe delivery list" → the back link "All reminders", its title, an "Active" badge, a schedule line ("Every … at <time> · next one …"), and Pause and Edit repeat buttons.
69. [REM-12] Read the rest → "Past reminders" (Newest first) and a "Repeats" box with How often, Time, Started, Ends, Next and After that, "Skip next (…)", "Stop repeating", and Advanced closed.
70. [REM-12] Check the past list → either "No past reminders yet" or rows with plain statuses (Done, Skipped, Not marked done, Paused, Moved).
71. [REM-12] With more than 20 past reminders *(if reachable)* → "Showing 20 of N" and "Show older".
72. [REM-12] Click "+ New reminder" in the header → you return to /reminders with the composer open.
73. [REM-12] Click "All reminders" → /reminders.
74. [REM-13] On "Water the sourdough starter…", click "Skip next" → a dialog "Skip today's reminder?" (or the next date) that names the exact date and time skipped and says "The next one is …", with "Keep it" and "Skip today".
75. [REM-13] Click "Keep it" → nothing changes. Open it again and click Skip → the dialog closes, Next moves on, a Skipped row is added and the toast reads "Skipped today. Next one: …".
76. [REM-15] Click "Edit repeat" → a dialog with Message, read-only "Repeats: Every …" with "To stop it, use Stop repeating.", Time, Every N, day toggles, Starts ("Changes apply from this date."), Ends, Advanced, and "Only future reminders change. Past reminders stay as they were."
77. [REM-15] Change the time → the summary shows "… at <new> (was <old>). Next one: …".
78. [REM-15] Click "Save changes" → the dialog closes, the schedule line updates and the toast reads "Repeat updated: …".
79. [REM-15] On a weekday series, untick every day and save → a no-day error under the toggles.
80. [REM-15] Discard without changes, then with a change → the first closes at once, the second asks first.
81. [REM-16] Click Pause in the header → the button shows "Pausing…" (off), then a Paused badge and banner, and a toast with Undo.
82. [REM-16] Click Resume → Active again, with the toast "Resumed. Next one: …".
83. [REM-17] Go offline and click Pause → "Couldn't pause" with "Try again". Back online, "Try again" runs the same change.
84. [REM-17] Open the page in two tabs, pause in tab 1, then save Edit repeat in tab 2 → a "changed somewhere else" banner with Refresh. Refresh reloads the page.
85. [REM-20] On the repeating page open Advanced → Timezone, Version, Repeat ID, Rule and Next reminder ID, all wrapping inside the box.
86. [REM-14] On "Review last month's bakery numbers", click "Stop repeating" → a dialog "Stop repeating "<title>"?" with "There won't be any more reminders… Your N past reminders stay here. To start again later, create a new reminder.", and "Keep it" and "Stop repeating".
87. [REM-14] Click "Stop repeating" → "Working…", then the page shows Stopped with history kept, the toast reads "Stopped repeating. Past reminders are kept." and the row is gone from Upcoming.

## E. Reminder page-wide states

88. [REM-18] Go offline and reload /reminders → "Reminders are temporarily unavailable", "Your reminders are safe. Aura will still remind you on time.", with "Try again" and "Dismiss". Any rows already loaded stay, under "Showing what was loaded before the problem."
89. [REM-18] Click Dismiss, then go online and click "Try again" → the banner hides, then the list reloads.
90. [REM-18] Sign out in another tab, then click anything on /reminders → "Your session ended", "Sign in again to see your reminders. Nothing was changed.", one button "Sign in again", the list cleared, and no retry.
91. [REM-18] Click "Sign in again" → the sign-in page, then back to /reminders.
92. [REM-18] Sign in with a second, non-owner test account *(if reachable)* → a no-access message ("You don't have access to these reminders" or the owner-only page) with no retry button.
93. [REM-19] Visit http://aura.localhost:4200/reminders/not-a-real-id → "We can't find this reminder", "It may have been deleted, or the link is wrong." and "Back to Reminders", which goes to /reminders.
94. [REM-19] Visit http://aura.localhost:4200/reminders/series/not-a-real-id → the same not-found message and button.

## F. Briefings list and new briefing (/briefings, /briefings/new)

95. [BRF-01] Click the Briefings tab → "+ New briefing" in the header, the intro "A short summary of your day from your calendar, reminders and chosen files, ready at a time you pick.", and "Your briefings" with "2 briefings".
96. [BRF-01] Read the cards → "Morning bakery briefing" and "Evening wind-down briefing", each with a "Paused" pill, "Every day at <time>", a sources line ending "your reminders", and "Paused since … · none until you resume".
97. [BRF-01] Click the name "Morning bakery briefing" → /briefings/<id>.
98. [BRF-13] Open the … menu on a paused card → Resume, Edit (NEW) and "Delete…". On an active card the first item is Pause.
99. [BRF-13] Choose Edit from the card menu → the briefing page opens with the edit panel open.
100. [BRF-01] Throttle to Slow 3G and reload → card skeletons, with the header and tabs still in place.
101. [BRF-01] Go offline and reload → "Briefings are temporarily unavailable", "Your briefings still arrive on time. Refresh to try again." and "Refresh".
102. [BRF-01] On an account with no briefings *(if reachable)* → "Get a morning summary", "Aura combines your calendar, reminders and chosen files into one short read each day." and "New briefing".
103. [BRF-02] Click "+ New briefing" → /briefings/new with the back link "All briefings", the title "New briefing" and "Aura puts your calendar, reminders and chosen files into one short read each day."
104. [BRF-02] Check the defaults → Name "Morning briefing", Time 07:30 with "Every day, <city> time.", an Assistant field with "The assistant that writes your briefing.", and "First one: tomorrow, <date> at 07:30." above "Discard draft" and "Create briefing".
105. [BRF-02] Throttle and reload the form → "Loading calendars…" skeletons, with "Create briefing" off until they load.
106. [BRF-03] Read "What to include" → "Pick at least one calendar and one file.", "Your reminders" marked "Always included", a Calendars list (or "Connect a calendar" if none) and a Files list with "Only files that are ready can be used. N picked."
107. [BRF-03] Click "Connect a calendar" or "Manage calendars in Connections" → /integrations/calendar. Go back.
108. [BRF-03] With no ready files *(if reachable)* → "Review file access", which opens /documents.
109. [BRF-03] With more files than fit → "Show N more files" adds the rest to the checklist.
110. [BRF-03] Go offline and reload the form → a sources-incomplete message with "Retry sources". Back online, Retry reloads the lists and keeps your ticks.
111. [BRF-05] Open the Assistant field → names only (for example Lantern Row planner, Trip scout, Reading companion), with no ids or version numbers. A turned-off assistant says why it can't be picked.
112. [BRF-05] Open "Advanced: timezone and assistant version" → a Timezone select, "The time above is in this timezone.", and "Assistant version: <name>, version N. The briefing keeps using this version until you edit it."
113. [BRF-05] With no eligible assistant *(if reachable)* → "Create an assistant", which opens /agents/new.
114. [BRF-02] Clear Name and click "Create briefing" → an error under Name, with focus on Name.
115. [BRF-02] Name it "Saturday market prep", set 06:45, pick the sources and click "Create briefing" → "Creating…", then the new briefing page with the toast "Briefing scheduled for 06:45." If the demo stack refuses, write down the banner text exactly.
116. [BRF-02] Start a new briefing, sign out in another tab, then click Create → "Your session ended". After signing in, the draft is still there.
117. [BRF-04] Change the name and click "Discard draft" → a dialog "Discard this briefing?" with "The name, time and the calendars and files you picked will be cleared. Nothing has been scheduled yet." and "Keep draft" and "Discard draft".
118. [BRF-04] Click "Keep draft" → the form is unchanged. Discard again and confirm → /briefings with the toast "Draft discarded."
119. [BRF-04] Open /briefings/new, change nothing and press Escape (or click "All briefings") → straight back to /briefings with no question.

## G. Briefing page, edit, get one now, past briefings and delete

120. [BRF-06] Open "Morning bakery briefing" → the back link "All briefings", the title, a "Paused" badge, "Every day at 07:30 · paused, none until you resume", and Edit and Resume buttons.
121. [BRF-06] Read the body → "Past briefings" (Newest first) with dated rows and pills (Delivered, Partly delivered), and "What it includes" with Your reminders, the calendars (Connected or Not connected), the files and "Written by Lantern Row planner".
122. [BRF-06] Throttle and reload → "Loading briefing…" skeleton.
123. [BRF-06] With more than 6 past briefings *(if reachable)* → "Showing 6 of N" and "Show older briefings".
124. [BRF-07] Click Resume → an Active badge and the toast "Resumed. Next one: tomorrow at 07:30."
125. [BRF-07] Click Pause → the button shows "Pausing…" (off), then the Paused badge and the toast "Paused. No briefings until you resume. Undo". Undo makes it active again. Leave it paused at the end.
126. [BRF-07] Pause in tab 1, then Resume in tab 2 on the same briefing → a conflict banner with Refresh.
127. [BRF-09] Resume the briefing and click "Get one now" (NEW) → the button reads "Preparing…" and is off, and a row "Preparing your briefing… reading your calendar" with a "Preparing" pill appears at the top.
128. [BRF-09] Wait → either a new past briefing row with the toast "Your briefing is ready. Read it" ("Read it" opens it), or "Your briefing couldn't be made" with the reason and "Nothing else was affected." plus "Try again". Pause the briefing again afterwards.
129. [BRF-14] If a past briefing didn't arrive or the calendar shows Not connected *(if reachable)* → a banner "This morning's briefing didn't arrive" with the reason, "Reconnect calendar" (opens /integrations/calendar) and "Try again" (same as Get one now).
130. [BRF-08] Click Edit → a side panel "Edit briefing" (NEW), prefilled, with Basics, What to include, Advanced, "Changes apply from the next briefing. Past briefings stay as they were.", "Discard changes" and "Save changes".
131. [BRF-08] Change the time to 07:00 and click "Save changes" → "Saving…", then the panel closes, the header shows 07:00 and a toast confirms ("Briefing updated. Next one: …").
132. [BRF-08] Clear the name and save → a field error. Discard without changes closes at once, and discard after a change asks first.
133. [BRF-08] Save in two tabs one after the other → a "changed somewhere else" banner in the second.
134. [BRF-16] Open Advanced on the briefing page → Timezone, Assistant version, Briefing ID, Last delivery, Version and "Retry sources", with the IDs wrapping inside the box.
135. [BRF-16] Click "Retry sources" → the calendars and files are checked again, with no page reload.
136. [BRF-11] Click a Delivered past row → a back link with the briefing name, "Briefing from <day date>", a Delivered pill, "Ready at <time>", a secondary "Delete this one's text…" in red text, and the briefing prose.
137. [BRF-11] Scroll down → "Used for this briefing" chips. A file chip opens Library › Files, and a calendar chip opens Connections.
138. [BRF-11] Open a "Partly delivered" row → the pill is "Partly delivered" and the page says which source was missing.
139. [BRF-16] Open Advanced on a past briefing → Delivery status, Sources, Number, Timezone, Past briefing ID, Briefing ID and Run.
140. [BRF-13] On the briefing page open the … menu on a past row → Open and "Delete this one's text…".
141. [BRF-12] Click "Delete this one's text…" → a dialog "Delete the text of this briefing?" with "The briefing from <date> stays in Past briefings with its date, but the text is gone for good. Aura can't write it again.", and Cancel and "Delete text".
142. [BRF-12] Click Cancel → nothing changes. Open it again and click "Delete text" → "Working…", the page shows the "Text removed" state with the date kept, and the toast reads "Text deleted. The date is kept."
143. [BRF-11] Go back to the briefing page → that row reads "You removed the text, the date is kept" with a "Text removed" pill.
144. [BRF-10] On "Evening wind-down briefing" open … › Delete… → "Delete Evening wind-down briefing?", "Choose what to remove. You can't undo this." and three checkboxes: "Stop future briefings", "Delete past briefings" and "Keep the dates, remove the text", each with its help line.
145. [BRF-10] Tick only "Keep the dates, remove the text" → the red button reads "Remove the text". Tick "Delete past briefings" → the third box turns off.
146. [BRF-10] Press Escape (or Cancel) → back on the page with nothing changed.
147. [BRF-10] Go offline and confirm → "Delete didn't work" and "Nothing was removed. Try again in a moment."
148. [BRF-10] Online, tick only "Keep the dates, remove the text" and confirm → you stay on the page, the rows show "Text removed", and the toast reads "Text removed from N past briefings. The dates are kept."
149. [BRF-10] Delete "Saturday market prep" (or the evening briefing) with only "Stop future briefings" ticked → /briefings, the toast "<name> deleted. Its N past briefings are kept." and the card is gone.
150. [BRF-15] Visit http://aura.localhost:4200/briefings/not-a-real-id → "We can't find this briefing", "It may have been deleted, or the link is wrong." and "Back to Briefings", which goes to /briefings.
151. [BRF-15] Sign out in another tab, then act on /briefings → "Your session ended", "Sign in again to see your briefings. Nothing was changed." and "Sign in again", which brings you back to the same page.

## H. Workflows list, templates and new workflow (/workflows)

152. [WF-01] Click the Workflows tab → "+ New workflow" in the header, the intro "A workflow is a short list of steps Aura follows for you, like writing a summary and asking you before it's shared.", and "Your workflows" with a count.
153. [WF-01] Read the cards "Weekly order check" and "Trip packing nudge" → each shows its name, a "Draft" pill, "Save it to start running · 2 steps" and "Never run".
154. [WF-01] Click a card → /workflows/<id>.
155. [WF-01] Throttle and reload → card skeletons ("Loading workflows…" for screen readers), and the templates stay hidden until the list loads.
156. [WF-01] Go offline and reload → "Workflows are unavailable" with "Try again".
157. [WF-01] On an account with no workflows *(if reachable)* → "No workflows yet", "Start from a template above, or build your own with up to 8 steps." and "New workflow".
158. [WF-02] Scroll to "Start from a template" (NEW) → "Pick one, change what you like, then save. Nothing runs until you do." and 4 cards (Weekly summary, Bill check before payday, Ask me before sending a note, Follow up later), each with "Use template". There is no email, download or news wording.
159. [WF-02] Click "Use template" on "Follow up later" → /workflows/new filled with its name, steps and questions, plus an info banner. Click "All workflows" → nothing was created.
160. [WF-04] Click "+ New workflow" → "New workflow", a "Draft · not saved yet" pill, "Give it a name and add the steps Aura should follow. Nothing runs until you press Save and use.", Run now (off), "Save draft" and no "Save and use".
161. [WF-04] Read the form → Name ("Up to 80 characters. You can change it later."), Steps "0 of 8" with "Add a step to begin", Run inputs "No questions yet…", a "How a workflow works" box, "Start from a template instead", and Run history "No runs yet. Press Save and use, then Run now."
162. [WF-04] Hover Run now → the tooltip "Can't run yet. Save the draft, then press Save and use."
163. [WF-04] Click "Save draft" with no name → an error under Name, with focus moved there.
164. [WF-04] Type "Oven clean nudge" and click Cancel → back on /workflows, and no new card.
165. [WF-04] Create "Oven clean nudge" again and click "Save draft" → the toast "Draft saved. It won't run until you press Save and use.", the URL becomes /workflows/<id>, the pill reads "Draft not in use yet" and "Save and use" appears.

## I. Workflow editor and steps (/workflows/:id)

166. [WF-03] Open "Weekly order check" → the back link "All workflows", its name, the pill "Draft not in use yet", Run now (off), "Save draft" and "Save and use".
167. [WF-03] Read the sections → Basics, Steps ("Runs top to bottom", numbered cards each with Edit and …), "Add step", "2 of 8 steps used.", Run inputs, Advanced (closed) and Run history ("No runs yet. Press Save and use, then Run now.").
168. [WF-03] Read the "Ask me first" card → "The workflow pauses here until you approve or decline in Inbox." and "If you decline, the run stops here and later steps don't run."
169. [WF-03] Change the name by one letter → the pill becomes "Unsaved changes". Click "Save draft" → it returns to "Draft not in use yet".
170. [WF-03] Throttle and reload → a detail skeleton ("Loading workflow…").
171. [WF-07] In "Oven clean nudge" click "Add step" → an inline picker "Add a step: what happens next?" with An assistant does a task, Ask me first ("Pauses until you approve or decline in Inbox."), Wait until ("Waits until a date and time you give it, up to 30 days."), Send me an update ("Posts a message to Inbox › Updates.") and Close.
172. [WF-05] Pick "An assistant does a task" → a new card opens as "Step 1 · Editing" with Step name ("Shown in Run history and in Inbox."), Assistant, the link "Create new assistant", "What should it do?" with a counter "/ 4,096", "What it works from", the 5-minute note, Done, and "Undo changes to this step".
173. [WF-05] Open the Assistant select → Lantern Row planner, Trip scout and Reading companion. Turned-off assistants are shown but can't be picked.
174. [WF-05] Click Done with no assistant and no instructions → errors show under those fields.
175. [WF-05] Pick "Lantern Row planner", type "List what needs cleaning in the deck oven this week" and click Done → the card folds and shows "Assistant: Lantern Row planner" and "Works from: …".
176. [WF-05] Click "Create new assistant" *(optional)* → the new-assistant form. After creating it you come back with it picked.
177. [WF-07] Open "Add step" again → "An assistant does a task" is marked "Used" with "Already used in step 1. A workflow can have one."
178. [WF-07] Keep adding steps until there are 8 → "Add step" turns off and says why.
179. [WF-06] Edit an "Ask me first" step → Step name, "What it shows you" and "If you decline, or don't answer in 7 days, the run stops here and later steps don't run."
180. [WF-06] In "Trip packing nudge" edit "Wait until" → it waits until a run input ("Send at"-style answer), with the 30-day limit. Edit "Send me an update" → a Message source only, and no condition field.
181. [WF-06] Clear the "Send me an update" message source and click Done → an error under that field, with a red edge on the step.
182. [WF-08] Open … on step 2 → Move up, Move down, "Duplicate step" and "Remove step".
183. [WF-08] Click "Move up" → the step moves, with no toast.
184. [WF-08] Click "Duplicate step" on a non-assistant step → a copy appears right below, open for editing.
185. [WF-08] Click "Remove step" → a dialog "Remove step N?" naming the step, a warning if a later step depends on it, "Nothing changes for real until you press Save and use.", and Cancel and "Remove step".
186. [WF-08] Confirm → the toast reads "Step N removed. …" with Undo, and Undo puts it back.
187. [WF-10] In Run inputs click "Add input" → a row with "Question to ask", "Answer type" (Short text / Date and time) and Remove. Remove deletes the row.
188. [WF-10] Leave a question blank and press "Save and use" → an error under that question.
189. [WF-11] In "Oven clean nudge", leave a required field empty and press "Save and use" → a summary banner "N things to fix before saving" with a link per problem, focus on the first problem's field, and each step showing its own message (red edge, red step number and text).
190. [WF-11] Click a link in the summary → focus jumps to that field. "Save draft" still works while there are problems.

## J. Save and use, run now, run history and run view

191. [WF-12] Open "Weekly order check" and click "Save and use" → a dialog "Check before saving" with "After you press Save and use, version N is what runs from now on.", the steps in plain words, "Aura will ask you each time" with the questions, a Limits list, and Cancel and "Save and use".
192. [WF-12] Press Escape → back in the editor with focus on "Save and use".
193. [WF-12] Open it again and click "Save and use" → "Saving…", then the dialog closes.
194. [WF-13] Look at the page → a green banner "Saved and in use" that names the version that now runs, a small secondary "Run it now", a dismiss ×, the pill "All changes saved", both save buttons off ("Nothing to save") and Run now as the main button.
195. [WF-13] Dismiss the banner → it closes.
196. [WF-01] Go to /workflows → "Weekly order check" is now Active with "You start it with Run now · 2 steps".
197. [WF-14] Click Run now → a dialog "Run Weekly order check now", "Aura asks you these each time Weekly order check runs.", the question with a counter, "This run uses version N, the one you saved last.", and Cancel and "Start run".
198. [WF-14] Click "Start run" with the answer empty → an error under it, with focus on it.
199. [WF-14] Click Cancel, reopen Run now → the answers were not kept.
200. [WF-14] Type "Ask the mill if rye flour can come Thursday instead of Friday" and click "Start run" → "Starting…", then the run view at /workflows/<id>/instances/<run id>.
201. [WF-16] Read the run view → the back link "Weekly order check", "Run from today, <time>", a status pill, "Step N of 2 · started by you with Run now", Cancel run, and Steps "N of 2 done".
202. [WF-16] Read the side and Advanced → About this run (Started, Version, Progress, Your answers), and Advanced (Run id, Version used, Status, Saved progress points). "Clear this run…" is off with "You can clear a run once it has finished."
203. [WF-16] Watch without reloading → the steps update by themselves, with no "Live" chip on screen.
204. [WF-17] When the "Ask me first" step is reached → a banner "Waiting for your OK" with "Live: this page updates on its own." and "Open in Inbox". The step reads "Needs you · Waiting for you since <time> · stops on <date 7 days later> at <time> if you don't answer".
205. [WF-17] Check the sidebar → the Inbox badge has gone up by one.
206. [WF-17] Click "Open in Inbox" → /approvals with that request. Approve it and come back → a "You approved …" update, and the run finishes as Done.
207. [WF-16] Expand the finished steps ("N finished steps") and "What it made" → both open in place.
208. [WF-15] Go back to the editor → Run history shows the run with its date and time, a Done pill, a plain line ("All 2 steps finished…") and Details. Details opens the run view.
209. [WF-14] On "Trip packing nudge", Save and use, then Run now → the date and time are separate fields with "Your time (<city>). Up to 30 days from now." A date more than 30 days ahead gives an error.
210. [WF-14] Start it with a time 2 minutes ahead and a short packing note → the run view shows "Wait until" in progress, then "Send me an update" Done, and the note appears in Inbox › Updates.
211. [WF-18] Start another "Weekly order check" run and, while it waits for you, click "Cancel run" → "Cancel this run?" with "Step 2 is waiting for your OK. If you cancel, nothing else happens…", and "Keep running" and "Cancel run".
212. [WF-18] Click "Keep running" → nothing changes. Confirm "Cancel run" → the header shows "Cancelling…" with Cancel run off, then "Cancelled".
213. [WF-15] In Run history, a waiting run row shows "Waiting for your OK · Open in Inbox" and "Cancel run". "Open in Inbox" goes to the request.
214. [WF-15] With more than 10 runs *(if reachable)* → "Show older runs" loads more in place.
215. [WF-19] On a failed run *(if reachable)* → "Try step N again" opens "Try step N again?" (Cancel / Try again) and the step then shows Working, and "Stop at this step" opens "Stop at step N?" (Cancel / Mark as failed).
216. [WF-19] On a step marked "Not sure it finished" *(if reachable)* → its Advanced has "Did step N finish?" with "It finished" / "It didn't finish" and Confirm.
217. [WF-17] Leave a run waiting for 7 days *(if reachable)* → "You didn't answer in 7 days, so the run stopped. Nothing was posted." and the later steps read "Didn't run".

## K. Versions, delete, clear and stop for good

218. [WF-20] In "Weekly order check" open Advanced → Workflow id, "Saved version: Version N · saved <date>", a Draft line, "See earlier versions (N)", and Delete options (Discard draft, Stop this workflow for good, Delete saved version N).
219. [WF-20] Make an edit, "Save draft", then click "See earlier versions" → a side panel "Versions of Weekly order check" with "Each save makes a new version…" and rows such as "Draft · not in use yet" (with Discard draft), "In use" (with "Stop using this version") and "used by N runs".
220. [WF-20] Press Escape → the panel closes and you are back in the editor.
221. [WF-21] Advanced › "Discard draft" → "Discard your draft?" with "…Version N keeps running as it is.", and "Keep editing" and "Discard draft". Confirm → the toast "Draft discarded." and the version in use stays.
222. [WF-21] On a finished run open Advanced › "Clear this run…" → "Clear this run?" with all 4 ticked (Results, Step details, Saved progress points, The run itself), each with a help line, and a button "Clear 4 parts".
223. [WF-21] Untick Results → the button count drops to 3. Confirm → the run stays in Run history as "Partly cleared" with "This run was cleared. Some parts are still kept: …" and "Clear the rest".
224. [WF-15] Click "Clear the rest" → "Clear the rest of this run?" with checkboxes. Confirm → the toast "Run cleared." and the row disappears.
225. [WF-21] Clear a whole finished run with all 4 ticked → the toast "Run cleared." and you are back on the editor without that run.
226. [WF-21] Go offline and try a delete or clear → either Failed (retry with the red button) or "Not sure it worked" with Refresh and Close, with delete kept off until you refresh.
227. [WF-20] In Versions, click "Stop using this version" on the in-use one → it reads "Not in use" and Run now turns off until you press "Save and use" again.
228. [WF-21] Delete a version that is not in use → "Delete version N?" with "…This can't be undone.", Cancel and "Delete version". Confirm → the toast "Version N deleted."
229. [WF-22] On "Oven clean nudge" (saved and in use), open Advanced › "Stop this workflow for good" → "Stop Oven clean nudge for good?" with "Oven clean nudge won't run again and you won't be able to change it." and bullet notes, and "Keep it" and "Stop for good".
230. [WF-22] Confirm → the toast "Oven clean nudge stopped." The page shows a "Stopped" badge, the banner "This workflow is stopped" ("It won't run again and can't be changed…"), Steps "Read only" and the primary "Edit as new draft".
231. [WF-22] Go to /workflows → the Stopped card is last in the list, and clicking it opens the stopped view.
232. [WF-22] Click "Edit as new draft" → the editor with a new draft copied from the last version.
233. [WF-21] On a stopped workflow open Advanced › "Delete this workflow" → "Delete <name>?" with "This removes the stopped workflow and all its saved versions… This can't be undone.", and Cancel and "Delete workflow". Confirm → /workflows with a toast.

## L. Workflow page-wide states

234. [WF-23] On a run view go offline for 30 seconds → quiet "Reconnecting…" text, then "Live updates stopped" with "Reconnect". Back online, Reconnect → the banner goes and live updates resume.
235. [WF-23] Open the same workflow in two tabs, "Save draft" in tab 1, then in tab 2 → "It changed somewhere else. Refresh and try again." with Refresh. Refresh loads the latest.
236. [WF-23] If a change can't be confirmed *(if reachable)* → "We're not sure your last change went through", with Refresh only. Retrying stays off until you refresh.
237. [WF-24] Visit http://aura.localhost:4200/workflows/not-a-real-id → "We can't find this workflow" and "All workflows".
238. [WF-24] Visit /workflows/<a real id>/instances/not-a-real-id → "We can't find this run", "It may have been cleared. The workflow is still there. Any parts of the run that are still kept can be cleared from Run history." and a back link to the workflow.
239. [WF-24] Sign out in another tab, then act on /workflows → "Your session ended" and "Sign in again", which returns you to the same address.
240. [WF-24] With a non-owner test account *(if reachable)* → "You don't have access to workflows" (or the owner-only page) with "Check again", and no other retry.

## M. Cross-cutting checks for Automations

### Phone width (375px)

241. [REM-01] In DevTools device mode at 375 × 812, open /reminders → no sideways scroll, a top bar with menu, Aura, Inbox and "+ New chat", and 16px side margins.
242. [REM-01] Swipe the tab strip Reminders · Briefings · Workflows → it scrolls sideways inside itself, not the page.
243. [REM-01] Tap the menu button → the sidebar opens as a drawer with Automations highlighted. Escape or a tap outside closes it.
244. [REM-01] Look at long reminder titles → they cut off with "…" and nothing pokes past the screen edge.
245. [REM-03] Tap "+ New reminder" → the composer opens as a full-screen sheet, and the buttons are at least 44px tall.
246. [REM-06] Tap a one-off row → the details open full screen with a way back. [REM-15] "Edit repeat" opens as a bottom sheet.
247. [BRF-02] Open /briefings/new → one column, the checklists fit, and the buttons are reachable at the bottom.
248. [BRF-08] Open Edit on a briefing → it opens full screen.
249. [REM-09] Open the delete reminder dialog, and [BRF-10] the delete briefing dialog → both open as bottom sheets with every button visible.
250. [WF-09] Open "Weekly order check" → tabs Steps · Run inputs · Runs · Details, "Previous / Step N of M / Next", and a sticky bar with Run now (icon), "Save draft" and "Save and use".
251. [WF-09] Tap Next on the last step → "This is the last step". The Details tab holds Name and Advanced (versions, Discard draft, Stop for good).
252. [WF-14] Open Run now on a phone → a bottom sheet, with date and time as separate fields.
253. [WF-16] Open a run view → one column, the steps stack, and the IDs wrap. [REM-20] [BRF-16] [WF-20] The Advanced IDs wrap in every area.

### Light and dark

254. [REM-01] Switch the account menu theme to Light, then Dark, then Automatic → every Automations page follows at once, and Automatic matches the operating system.
255. [REM-01] In Dark, check /reminders, History, the drawer and the series page → no white or light boxes left behind, the text is readable, and the pills (Due, Paused, Done, Deleted) show colour plus a word.
256. [BRF-06] In Dark, check the briefings list, the briefing page and a past briefing → the pills (Paused, Delivered, Partly delivered, Text removed) are readable and the prose has good contrast.
257. [WF-03] In Dark, check the editor, an open step, the step menu and Versions → the cards, inputs and borders are visible, and the step error edge is red with text.
258. [WF-16] In Dark, check the run view and the "Waiting for your OK" banner → the warning colour is readable, with no hard-coded light background.
259. [REM-09] Open any dialog in both themes → the background behind it darkens (more so in dark), and the dialog surface is clearly raised.
260. [REM-03] Tab through the composer in both themes → a 2px focus ring is clearly visible on every control.

### Keyboard only (put the mouse away)

261. [REM-01] From the top of /reminders press Tab repeatedly → the order is sidebar, page header, tabs, "+ New reminder", chips, then rows, with a visible focus ring each time.
262. [REM-01] Focus the Reminders tab and press the Right and Left arrows → focus moves Reminders ↔ Briefings ↔ Workflows. Enter or Space opens the tab, and Home and End jump to the first and last tab.
263. [REM-03] Create a reminder by keyboard alone (Enter on New reminder, type, Tab to Date and Time, Space on day toggles, Enter on "Save reminder") → it saves and focus doesn't get lost.
264. [REM-06] Press Enter on a row → the drawer opens with focus inside, Tab stays in the drawer, and Escape closes it and returns focus to the row.
265. [REM-10] Press Enter on a row's … button → the menu opens, arrow keys move through it, the Right arrow opens Snooze, and Escape closes it with focus back on …. Check [REM-11] [BRF-13] [WF-08] the same way.
266. [REM-09] Open any confirm dialog → focus lands inside (on the safe button), Tab can't leave it, Escape closes it and focus returns to the button that opened it. Check [REM-13] [REM-14] [BRF-04] [BRF-10] [BRF-12] [WF-12] [WF-18] [WF-21].
267. [BRF-10] In the delete briefing dialog, use Tab and Space on the checkboxes → the red button's wording updates.
268. [WF-04] Build "Oven clean nudge" by keyboard: name, Add step, pick a kind, fill it, Done, Save draft → every step can be done without the mouse.
269. [WF-11] Press "Save and use" with problems → focus jumps to the first problem, and Enter on a summary link moves focus to that field.
270. [WF-14] Run a workflow by keyboard: Run now, fill the answers, Start run, then Tab to "Open in Inbox" → it all works.

### Reduced motion

271. [REM-06] Turn on "Reduce motion" (Windows › Accessibility › Visual effects › Animation effects off, or DevTools › Rendering › prefers-reduced-motion: reduce) and open the drawer, a dialog and a toast → they appear without sliding or zooming.
272. [REM-01] With reduced motion, reload a list → the skeletons don't shimmer and nothing moves on its own. [BRF-09] The "Preparing…" row and [WF-16] the run progress still show their state in words.

### Screen reader (Narrator or NVDA)

273. [REM-01] Move to the tabs → they read as "Reminders, tab, selected, 1 of 3" (or similar) and the chips read their counts.
274. [REM-01] Move to a row checkbox → it reads "Mark <reminder title> done" (or similar), not just "checkbox". A repeating row's icon reads as "Repeats", not as an unlabelled image.
275. [REM-10] Move to a row's … button → it reads "More options for <title>" (or similar).
276. [REM-03] Save a reminder → the toast is read out without focus moving, and the field errors are read with their fields.
277. [BRF-01] Reload Briefings → "Loading your briefings" is read once. [WF-01] On Workflows → "Loading workflows…".
278. [WF-08] Move a step up → "Step moved to position N" is read out.
279. [WF-16] Read the status pills and step states → they read as words ("Needs you", "Done", "Not started"), not colours.
280. [REM-09] Open any dialog → its title is read first, for example "Delete this reminder?, dialog".
281. [REM-12] Check the browser tab title on /reminders, a series page, /briefings/:id and a workflow editor → each names the page.
