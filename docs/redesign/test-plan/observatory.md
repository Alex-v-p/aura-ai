# Phase 2 browser test plan: Observatory

Covers coverage rows OBS-H-01 to OBS-H-22, OBS-P-01 to OBS-P-26, OBS-Q-01 to OBS-Q-28 and OBS-M-01 to OBS-M-21 in [`../coverage.md`](../coverage.md). Design: [`../design-summary.md`](../design-summary.md), boards in [`../canvas/observatory/`](../canvas/observatory/).

## How to use this plan

- **Observatory:** http://observatory.localhost:4300 (written `O` below, for example `O/health`). **Aura:** http://aura.localhost:4200. In Aura you can also open it from Settings › Advanced › Open Observatory.
- Sign in with the local owner test account for this stack. Never use a real password from another service.
- Text in "double quotes" is the exact copy from the design. Numbers, times, chat titles and model names on the boards are examples, so yours will differ. Check the labels and layout, not the figures.
- **Before you start:** in Aura, send one message in any demo chat, ask "Trip scout" one question, and run the workflow "Weekly order check" once. That gives you fresh runs to look at.
- **Destructive steps** (delete, make baseline, cleanup, close incident) are marked **(local demo only)**. Do them only on this local stack.
- For each step, write Pass or Fail. If it fails, add a screenshot and the row id.

## A. Shell, sign-in and the non-owner page

1. **OBS-H-04** Open `O/health` in a new private window. → A card reading "Checking your session…" and "This takes a second." shows briefly and moves on without any click.
2. **OBS-H-05** Wait for the page to settle (you are not signed in). → Brand-only header (no tabs). Card "Sign in to the Observatory" with "This page is only for Aura's owner. Sign in with your owner account to see how Aura is doing." and one button, "Sign in as owner".
3. **OBS-H-05** Open `O/problems` while signed out, click "Sign in as owner" and sign in as the owner. → You land back on Problems › Failed with no extra message.
4. **OBS-H-01** Look at the header. → It shows "Aura Observatory" with "How Aura is doing", tabs Health · Problems (with a count) · Quality · More, a "Working" badge, "Updated x min ago", Refresh, and a round "O" button.
5. **OBS-H-01** Click Health, Problems, Quality and More in turn. → The address changes to /health, /problems, /quality and /more, and the current tab is highlighted.
6. **OBS-H-01** Click the number on the Problems tab. → /problems opens with the Failed tab selected.
7. **OBS-H-01** Click Refresh. → It shows "Updating…", then "Updated just now". The page does not reload or jump.
8. **OBS-H-01** Click the brand "Aura Observatory". → Health opens.
9. **OBS-H-02** Hover over the "Working" badge, then Tab to it. → A tooltip reads "Live updates are on".
10. **OBS-H-11** Click "O". → A menu opens over a dimmed page: "Owner", "Signed in to the Observatory", Theme (Auto / Light / Dark), "Open Aura" (marked New tab) and "Sign out".
11. **OBS-H-11** Pick Dark, then Light. → The page switches theme straight away and the menu stays open.
12. **OBS-H-11** Click "Open Aura". → Aura opens in a new tab on Today.
13. **OBS-H-11** Open the menu again and press Escape. Then open it and click outside it. → Both times the menu closes and focus is back on "O".
14. **OBS-H-11** Choose "Sign out". → The item shows "Signing out…" and the other items are disabled.
15. **OBS-H-06** Wait. → Card "You're signed out of the Observatory" with "Sign in again whenever you want to check on Aura." and "Sign in as owner". No tabs.
16. **OBS-H-06** Click "Sign in as owner" and sign in. → Health opens.
17. **OBS-H-07** Sign out in a second tab, go back to the first tab and click Refresh. → You see "Your session expired" with "Sessions end after a while to keep the Observatory private. Sign in again to pick up on the same page." (or, on Health, the verdict offers "Sign in as owner").
18. **OBS-H-07** Click "Sign in as owner" and sign in. → You return to the same page you were on.
19. **OBS-H-08** Sign in with a non-owner test account (ask the stack owner for one). → "This account can't open the Observatory", then "You're signed in as" with that account's address, and "Only Aura's owner can open the Observatory, so no session was created. Sign out, then sign in with the owner's account." No Try again button and no automatic retry.
20. **OBS-H-08** On that page, click "Use the owner account". → The owner sign-in page opens. Go back and click "Sign out". → The signed-out card from OBS-H-06 appears.
21. **OBS-Q-01** While signed out, open `O/quality`, then `O/more/charts`. → Both show the sign-in card. After signing in you land on the page you asked for.

## B. Health

22. **OBS-H-22** Open `O/health` and watch the first load. → Grey skeletons in the shape of the verdict, tiles and list. The header says "Connecting…" or "Checking…" and Refresh is disabled.
23. **OBS-H-13** Look at the verdict. → One of these: "Everything is working" (green), "Something needs a look" (amber), or "No answers yet today" (grey, never green). Each comes with a line like "Checked 2 minutes ago."
24. **OBS-H-13** If the verdict is amber, click "See failed answers". → /problems opens on Failed.
25. **OBS-H-14** Click "Based on 4 checks". → It opens in place with 4 rules ("Fewer than 5% of answers failed in the last hour", "No serious alert is open", "Background work checked in within the last 2 minutes", "Our numbers are less than 5 minutes behind"). Each rule shows its value plus an icon and the word Met, Not met or Unknown.
26. **OBS-H-14** Read the explainer's closing line. → All met: 'If we can't get fresh numbers, this says "Can't check right now" instead of showing green.' One not met: 'One check not met is enough to show "Something needs a look".'
27. **OBS-H-14** Click "Based on 4 checks" again, then reopen it and press Escape. → It closes both times.
28. **OBS-H-15** Look at the Today row. → Four tiles: "Today" (answers, failed, "See problems"), "Speed" ("typical answer", "Slowest 1 in 20 took … or more"), "Waiting" ("in the queue"), "Background work" ("last check-in", Running).
29. **OBS-H-15** Click "See problems" (or the failed number). → /problems opens on Failed.
30. **OBS-H-16** Look at "Needs a look". → At most 3 items, each with a source link ("Problems · Alerts", "Quality" or "Problems · Failed"). With more than 3 it shows "3 of N" and "See all N". With nothing to show, a calm "Nothing needs a look" line.
31. **OBS-H-16** Click a "Problems · Alerts" item, go back, then click a "Quality" item. → /problems/alerts, then /quality.
32. **OBS-H-17** Look at "Usage, last 7 days". → "Text written by Aura", "about N words", "Busiest day was … Word counts are estimates.", 7 bars ending in "Today", and "By model" with percentages. With no usage it says "No usage yet in the last 7 days".
33. **OBS-H-17** Hover over "Text written by Aura". → A tooltip explains that words are counted from output tokens, about 0.75 words each.
34. **OBS-H-17** Click "Show as table", then "Hide table". → A day-by-day line or table opens under the chart, then closes. The page does not move elsewhere.
35. **OBS-H-17** Click "Open activity charts". → /more/charts opens.
36. **OBS-H-18** Look at the Cost card. → "Cost", "Not tracked yet", "Aura only counts the text it writes, not what it reads or what each model charges." No buttons and no "Needs backend work" note.
37. **OBS-H-19** Click "Show technical details". → It opens in place with "How the Observatory itself is doing (self-monitoring). Snapshot from HH:MM." and a grid that includes Intake lag, Query freshness lag, Storage and Query latest / P50 / P95, Rejected today, Storage failures today, and Intake state as a pill with a word (for example "Healthy").
38. **OBS-H-19** Click "Rejection reasons". → A table expands in place and scrolls inside its box, or reads "No refused messages in this snapshot".
39. **OBS-H-20** Open "Health history, recent snapshots". → A table with Observed / State / Intake lag / Backlog / Heartbeat age / Visibility lag, trend bars, and "Showing 12 recent snapshots, newest first. Updated HH:MM." (or "No health snapshots have been recorded yet").
40. **OBS-H-20** Click "Refresh history". → "Loading recent health snapshots…" with the button disabled, then the updated table.

## C. Problems: Failed, Slow, Alerts, Incidents, All runs

41. **OBS-P-01** Open `O/problems`. → Heading "Problems" with "Answers that failed or were slow, and alerts that need a look.", When chips (Today / Last 7 days / Last 30 days / Pick dates) and tabs Failed · Slow · Alerts · Incidents, each with a count. The header Problems count matches the Failed count.
42. **OBS-P-01** Click "Last 7 days". → The list and the tab counts update in place. Skeletons show in the list while the tabs and chips stay put.
43. **OBS-P-01** Click Slow, Alerts, Incidents, then Failed. → The address changes to /problems/slow, /problems/alerts, /problems/incidents, then /problems.
44. **OBS-P-02** Click "Pick dates". → A popover with From + Time, To + Time, "Times are in your time zone (…).", and Clear / Cancel / Apply.
45. **OBS-P-02** Set To earlier than From and click Apply. → An inline error appears and the popover stays open.
46. **OBS-P-02** Pick a valid range and Apply. → The chip shows the range (for example "18 Nov – 24 Nov") and the list updates.
47. **OBS-P-02** Reopen it and click Cancel. → Nothing changes. Reopen it and click Clear. → It goes back to Today.
48. **OBS-P-01** Pick dates a year ago with no runs. → "No problems in this period", in a calm tone (not red).
49. **OBS-P-03** On Failed, look at the list. → Groups by kind of error (for example "The model took too long to reply", "2 today"). Rows read 'Reply failed in "<chat title>"' with time · part of Aura · model, a duration and a "Failed" pill.
50. **OBS-P-03** Below the list. → "Grouped by kind of error. The technical name of each group is under Details › Advanced on the run." and a "See all runs" card: "Every answer and background job, with filters for status, part of Aura, model, deployment and dates."
51. **OBS-P-03** If a group has more than 5 rows, click "Show all N". Hover over a long title. → The group expands in place, and the long title is cut short with the full title in a tooltip.
52. **OBS-P-03** Click a run row. → The run page opens at /problems/<run>.
53. **OBS-P-03** With Today selected and nothing failed. → "Nothing failed today".
54. **OBS-P-04** Open Slow. → "Slow means it took longer than 20 seconds." and "Slowest first. Long jobs like research and workflows aren't counted, and failed answers are under Failed. The line on each bar marks 20 s." Rows are slowest first with a "Slow" pill and "Showing N of N today" (or "Nothing was slow").
55. **OBS-P-04** Click a slow row. → Its run page opens. If there is a "Load 50 more", it adds rows in place.
56. **OBS-P-05** Open Alerts. → Intro 'An alert fires when something crosses a rule, and recovers on its own. Acknowledge means "I've seen it"; it doesn't fix anything.', a link "Alert rules and quiet periods", and a table "Alerts in this period" with columns Alert / How serious / State / What was seen / How often / Actions (or "No alerts open").
57. **OBS-P-05** Check one row. → The group shows as "Group" plus 8 characters and "…" (full id in a tooltip). States are plain words (Firing, Recovered, Muted). Firing rows have Acknowledge, Mute and Open incident.
58. **OBS-P-05** Click an alert's name, then go back and click "Alert rules and quiet periods". → Both open /more/alerts.
59. **OBS-P-06** Click Acknowledge on a firing row. → A popover 'Acknowledge "<alert>"' asking "Why?" with: I'm looking into it / Known issue ("You know why and it will be fixed") / Fine for now ("You accept it as it is") / False alarm ("Nothing was actually wrong"). It also says "The alert stays in the list and still recovers by itself." and offers Cancel / Acknowledge.
60. **OBS-P-06** Pick a reason and click Acknowledge. → The button shows it is busy, then the toast "Alert acknowledged" appears and the row shows "Acknowledged: <reason>".
61. **OBS-P-06** Click Mute on a firing row, then Cancel. → Nothing changes. Click Mute again and confirm. → Toast "Alert muted" with "Unmute". The row shows "Muted · Unmute in More".
62. **OBS-P-07** Open Incidents. → Intro "An incident is your note that something is broken, with its status from open to closed. Every change is recorded." and the button "Open an incident". With no incidents it says "No incidents".
63. **OBS-P-08** Click "Open an incident". → Dialog "Open an incident" with "Write down that something is broken, so you can track it until it's fixed.", fields Title, How serious (Info / Warning / Error / Critical), Impact (None / Limited: some things are slower / Degraded: some things fail / Major: a main feature is down / Critical: Aura is unusable), "Related alerts (firing now)" with "Pick at least one.", and Cancel / Create incident.
64. **OBS-P-08** If no alert is firing. → "No firing alerts are available", and the dialog explains why Create incident is off.
65. **OBS-P-08** Press Escape. → The dialog closes and nothing is saved.
66. **OBS-P-08** Fill it in, tick an alert, and click Create incident. → "Create" shows busy, the dialog closes, the toast "Incident opened" appears, and the new card is at the top.
67. **OBS-P-08** On Alerts, click "Open incident" on a firing row. → The same dialog opens with that alert already ticked.
68. **OBS-P-07** Look at an incident card. → Title, "Opened HH:MM · N alerts linked", how serious, a progress line (Open · Looking into it · Worked around · Fixed · Closed), "Impact:", Advanced, "Move to" and "Change status". The footer reads "Showing N of N. Technical incident IDs are in each incident's Advanced details."
69. **OBS-P-07** Choose a non-final state in "Move to" and click "Change status". → It changes in place and the toast reads "Status changed to …".
70. **OBS-P-07** Click a linked alert name on the card. → /problems/alerts opens with that row highlighted.
71. **OBS-P-09** Choose Closed in "Move to" and click "Change status". → Dialog 'Close "<title>"?' with "Closing is final: a closed incident can't be reopened or changed. If the problem comes back, open a new incident." and Cancel / Close incident.
72. **OBS-P-09** Click Cancel (or press Escape). → The status is unchanged. Do it again and click Close incident **(local demo only)**. → Toast "Incident closed". The card reads "Closed. No further changes."
73. **OBS-P-10** Click "See all runs". → /problems/all with a breadcrumb back to Problems, "All runs", "Every answer and background job Aura ran, newest first.", "Filters" plus "No filters on", and the columns Run / Status / Started / Took / Model / Deployment / Open.
74. **OBS-P-10** Check the rows. → Each row has a title (for example 'Reply in "<chat>"') and the part of Aura, with no raw run ids. The last column is a "Steps" link. Below the table: "Showing the 50 most recent" and "Load 50 more".
75. **OBS-P-10** Click a run title, go back, then click "Steps". → /problems/<run>, then /problems/<run>/steps.
76. **OBS-P-10** Make the window narrow and scroll the table sideways. → The table scrolls inside its box, the header row stays visible, and the page itself does not scroll sideways.
77. **OBS-P-11** Click Filters. → Panel "Filter runs": Status (All, Failed, Succeeded, Running, Waiting, Cancelled, Unknown), Part of Aura (a searchable picker with counts), "More filters", "Clear filters" and "Apply filters".
78. **OBS-P-11** Click "More filters". → Model, Deployment, From and To appear in place, plus "Times are in your time zone (…)."
79. **OBS-P-11** Pick Failed and Chat answers, then click "Apply filters". → The panel closes, the list reloads, the summary reads "2 filters on: Failed · Chat answers", and the Filters button shows "2".
80. **OBS-P-10** Apply filters that match nothing. → "Nothing matches these filters" and "Clear filters". Click Clear filters. → The full list comes back.
81. **OBS-P-11** Set To earlier than From and apply. → An inline error. Then press Escape. → The panel closes and nothing is applied.

## D. Run page: What happened, Steps, Details, not found

82. **OBS-P-12** Open a failed run from Problems › Failed. → A split page: the list on the left and the run on the right. The run has a plain heading (for example "Reply failed: the model took too long"), a line 'Today HH:MM · chat "<title>" · took N s', and tabs What happened / Steps / Details.
83. **OBS-P-12** Read What happened. → A plain-language story (no codes), "Where it went wrong" with "See all steps", and Total time / Part of Aura / Model / Deployment.
84. **OBS-P-12** Look below the facts. → Buttons "Compare with a good run" and "Open this chat in Aura" with "Picks a recent run that worked, with the same model and part of Aura. You can also choose both runs yourself."
85. **OBS-P-12** Click "Open this chat in Aura". → A new tab opens that chat in Aura (aura.localhost:4200/conversation/…).
86. **OBS-P-12** If a related alert is named in the story, click it. → /problems/alerts opens with that alert highlighted.
87. **OBS-P-12** Click another run in the left list, then click the Close (x). → The panel switches to that run, then you are back on /problems.
88. **OBS-P-12** Hover over a long chat title in the run heading. → It is cut short with the full title in a tooltip.
89. **OBS-P-13** Click the Steps tab. → /problems/<run>/steps with "N steps · N records", the tiles Total time / Longest step / Errors / Partly recorded, and "N still running · N cancelled · N not recorded".
90. **OBS-P-13** Look at the step list. → Plain step names (for example "Found context in your files", "Writing the answer"), each with a state and a duration. A failing step is already open with "Failed here", and the note "The exact error message is not recorded yet, only the kind of error."
91. **OBS-P-13** Click a step that is closed. → It expands in place with its records.
92. **OBS-P-13** Look at "What Aura kept from this run". → Request / File passages / Prompt text / The answer / Thinking shown / Tool input and output, each with a word: "Kept", "Kept (N)", "Not in this run", "Nothing written" or "Not kept (capture rules)".
93. **OBS-P-14** Click "Show all steps". → It opens in place with "Captured content stays closed until you open it. Opening one item loads only that item, and only for you." Each step reads like "Tool · inside: the run · starts at +0.03 s" with a state chip and a duration.
94. **OBS-P-14** With more than 8 steps. → "Showing 8 of N steps" with "Show next N steps", which adds them in place.
95. **OBS-P-15** Open a kept text item (for example "Prompt text"). → Only that item loads. The text is shown as plain text with "Shown as plain text. Links and code in it never run."
96. **OBS-P-15** Open a kept PDF item, if there is one. → "Kept as a PDF, NNN KB. There is no preview for this type of file." Hovering over the size shows the exact type and bytes.
97. **OBS-P-15** Open an item that was not captured. → A plain reason (for example "Not captured: no words were written, so there was nothing to keep.").
98. **OBS-P-15** Click "Close captured content". → Every open item closes.
99. **OBS-P-16** Click "Delete captured content". → Dialog "Delete the captured content of this run?" saying exactly what is removed, then "Removed: N kept items", "Stays: the steps, timings and status of the run", "Your files in Aura are not touched", and Cancel / Delete captured content.
100. **OBS-P-16** Click Cancel (or press Escape). → Nothing is deleted.
101. **OBS-P-17** Click Delete captured content again and confirm **(local demo only)**. → "Deleting…" with the button disabled, then the notice "Captured content was deleted" on Steps. The delete button is now disabled.
102. **OBS-P-18** Click the Details tab. → /problems/<run>/details listing Status, Started, Took, Part of Aura, Model, Deployment, Recorded, and Logs "Not collected yet" with a short reason.
103. **OBS-P-18** Click Advanced. → "Technical names and raw records" opens in place: Error kind, Run status, Run ID, Trace ID, Deployment ID, Evidence manifests and Completeness. IDs are in a fixed-width font.
104. **OBS-P-18** Click the copy button next to Run ID. → Toast "Run ID copied".
105. **OBS-P-19** Open "Recorded phases", then open one phase. → The records for each phase show time, value and outcome. A long phase shows "Show next 20 phase records".
106. **OBS-P-20** If "Background work after the answer" is listed, open it. → A preview opens in place and says it is not part of the run's total time.
107. **OBS-P-21** Open "Raw step tree (spans)". → A waterfall of bars with "Show next 50 spans" when there are many, or "Trace lineage unavailable" with Retry.
108. **OBS-P-22** Open `O/problems/run_doesnotexist`. → Problems tab active. "We can't find this run" with "The link may be wrong or incomplete. Runs are listed in Problems and in All runs." and the buttons Browse runs and Back to Problems.
109. **OBS-P-22** Click Browse runs, go back, then click Back to Problems. → /problems/all, then /problems.
110. **OBS-P-22** Open a run that was removed by cleanup (after section I), if you have its link. → "This run is no longer kept" with "It is older than the Observatory keeps runs, or it was removed in More › Storage and cleanup. It still counts in Activity charts."

## E. Compare two runs

111. **OBS-P-23** On a failed run, click "Compare with a good run". → /more/compare opens with A as a recent run that worked (same model and part of Aura) and B as this run. The result is already shown. The address has no run ids.
112. **OBS-P-23** If no good run exists. → "No recent good run with the same model and part of Aura" and "Choose another run", which opens the empty compare form.
113. **OBS-P-24** Open `O/more/compare` directly. → Breadcrumb More, "Compare two runs", "Put two runs side by side to see which step was slower or different.", "Choose two runs", the pickers "A · compare against this" and "B" ("Search or pick a run"), Compare and Reset.
114. **OBS-P-24** Read the note under the pickers. → "Your picks stay on this page only. They aren't saved or added to the link. Only timings, steps and versions are compared, never chat text." With nothing picked: "Pick two runs to compare", a tip, and "Go to Problems".
115. **OBS-P-24** Type in picker A. → A searchable list of recent runs. Long labels are cut short.
116. **OBS-P-24** Pick the same run for A and B. → An inline error, and Compare does not run.
117. **OBS-P-24** Pick two different runs and click Swap. → A and B change places. Then click Reset. → Both picks and any result are cleared.
118. **OBS-P-25** Pick two runs and click Compare. → "A versus B · compared at HH:MM", then a plain headline sentence (for example "B was N s slower and failed…").
119. **OBS-P-25** Scroll the result. → In order: Summary (Status, Took, Started, Part of Aura, Model, Deployment, each marked Same or Different), "Steps side by side" with plain step names and bars, Versions in use, Parts of Aura, and Advanced last.
120. **OBS-P-25** Click Open A (or Open B). → That run's page opens at /problems/<run>.
121. **OBS-P-25** Go back to /more/compare and reload the page. → The picks are gone, because they are never put in the link.

## F. Problems on a phone

122. **OBS-P-26** Set the window to 375 px wide and open `O/problems`. → The list fills the width, the Failed/Slow/Alerts/Incidents strip scrolls sideways inside itself, and the bottom bar shows.
123. **OBS-P-26** Tap a run. → The run page fills the screen with "‹ Problems" at the top. The list, page heading and Problems tabs are hidden. The header keeps Refresh and "O".
124. **OBS-P-26** Open Steps and Details, and scroll the tables. → Tables scroll inside their boxes, nothing runs past the right edge, and copy buttons are easy to tap (44 px).
125. **OBS-P-26** Tap "‹ Problems". → /problems opens.

## G. Quality

126. **OBS-Q-01** Open `O/quality`. → "Quality" with "How good Aura's answers are, measured by test questions with known good answers." and "Run checks now". On a stack with no check runs: "No check runs yet" plus "Run checks now".
127. **OBS-Q-01** With check runs present. → A big "NN% passing", "was NN% in the check run before ·" plus a word (for example "Slightly worse"), "N of N test questions passed on <date>", a trend of the last 8 check runs, and "Weekly trend: not tracked yet."
128. **OBS-Q-01** Click "Show as table" under the trend. → An inline line of values ending "(oldest to latest)".
129. **OBS-Q-01** Look at "Latest checks". → Columns Check set / Last run / Passed / Result / Change, results in words ("Passing", "Below target (85%)", "4 need review"), and a "Check history" link.
130. **OBS-Q-01** Click a check set name. → /quality/runs/<result> opens. Go back and click "Check history". → /quality/history opens.
131. **OBS-Q-01** If "Got worse" lists more than 3 sets. → It stops at 3 with "See all N check sets", which expands in place.
132. **OBS-Q-02** Click a "Got worse" row. → A panel "<set>: what changed" with "N newly failing", "Compared with the check run on <date>." and a plain reason, then "Example questions" with Before / Now, "Open the run behind it in Problems", "See all N questions" and "Technical details". No model ids appear outside Technical details.
133. **OBS-Q-02** Click another "Got worse" row. → The panel swaps to that set.
134. **OBS-Q-02** Click "Open the run behind it in Problems". → The run page opens.
135. **OBS-Q-02** Go back and click "Technical details". → It leads to /more/experiments/regressions/<id> (the technical view of the same drop).
136. **OBS-Q-02** Copy the address of an open panel (/quality/regressions/<id>) and open it in a new tab. → Quality opens with that panel showing.
137. **OBS-Q-03** Click "See all N questions". → /quality/regressions/<id>/questions lists the changed questions (clamped to 2 lines), with "Showing 50 of N" and "Load more" when long. A question opens its run. Back returns to Quality with the panel open.
138. **OBS-Q-04** Open Check history. → Breadcrumb "Quality › Check history", "Every check run, newest first.", "Run checks now", the chips "Check runs" and "Setup changes", the filter "All check sets", and rows such as "<set> · N of N passed · NN% · Passing".
139. **OBS-Q-04** Click "Setup changes", then change the check set filter, then click "Load more". → The list swaps to setup changes, filters in place, and the next page is added ("Loading…" while it works).
140. **OBS-Q-05** Click a check run row. → /quality/runs/<result> with scores under plain measure names ("Right tool used", "Answer quality", "Your review") and a "How this run was made" disclosure. Breadcrumb links lead back to Quality and Check history.
141. **OBS-Q-05** Click "Open the run in Problems". → The run page opens.
142. **OBS-Q-06** Click "Run checks now". → Dialog "Run checks now" with "Runs one check suite now. Results show on Quality when it finishes, usually within 5 minutes.", Check suite, Judge, "Advanced runner details" (8 fields when opened), and Cancel / Start checks.
143. **OBS-Q-06** Pick a judge that isn't part of the chosen suite. → "This judge isn't part of <suite>. Pick <judge>." and "Can't start yet: the judge must belong to the chosen suite." Start checks is disabled.
144. **OBS-Q-06** Press Escape. → The dialog closes and focus is back on "Run checks now".
145. **OBS-Q-06** Fill it in correctly and click Start checks. → "Starting…" with the fields locked, then the toast "Checks started on <suite>. See progress". "See progress" opens /more/experiments/jobs.
146. **OBS-Q-18** On Quality, open Advanced. → "Baselines, judges and calibration, human reviews, datasets and evaluator versions live in More › Experiments and baselines." plus the raw outcome names pass, fail, inconclusive and needs_review. The link opens /more/experiments.

## H. Experiments and baselines (More › Experiments and baselines)

147. **OBS-Q-19** Open `O/more/experiments`. → Breadcrumb "More › Experiments and baselines" and "Test a change against a known-good version, and manage the test questions and judges behind Quality."
148. **OBS-Q-19** Look at the left list. → Groups: Overview; Test setup (Test question sets, Check suites, Judges, Check files); Running checks (Check jobs); Checking the judges (Human reviews, Judge qualification); Experiments (Experiments, Baselines, Compare with baseline, Regressions, History). The Overview has summary cards and a "New experiment" button (or "No experiments yet" with guidance).
149. **OBS-Q-07** Open Test question sets. → /more/experiments/datasets with the list, or "No test question sets yet" plus "Create sample set".
150. **OBS-Q-07** Click "Create sample set". → "Creating…", then the toast "Sample set created · 12 questions. See questions".
151. **OBS-Q-08** Click "See questions". → /more/experiments/datasets/<id> showing question ID, version and file count, with a note that the question text itself isn't shown. Back returns to the sets.
152. **OBS-Q-15** Click the bin icon on the sample set. → A confirm dialog titled by its heading, with What / Affects / What happens, and "Keep it" / "Delete set".
153. **OBS-Q-15** Click "Keep it" (or press Escape). → The dialog closes and focus is back on the bin button. Do it again and confirm **(local demo only)**. → "Working…", then the dialog closes and a toast appears.
154. **OBS-Q-09** Open Check suites, then click "New suite". → /more/experiments/suites/new with 2 main steps, Limits and Advanced.
155. **OBS-Q-09** Click Create with required fields empty. → A summary banner and per-field errors. "Check what is missing" moves focus to the first problem.
156. **OBS-Q-09** Complete it and create the suite. → A "Suite created" card. "Use this version" gives a toast, and "Run checks with it" opens Run checks now with the suite filled in.
157. **OBS-Q-10** Open Judges. → /more/experiments/judges with kinds in plain words (Rule-based, AI judge (runs on this computer), You). "Use this version" gives a toast.
158. **OBS-Q-11** Open Check jobs. → /more/experiments/jobs with waiting, running (with a progress bar), done and failed rows (or "No check jobs yet" plus "Run checks").
159. **OBS-Q-11** On a failed job, click "What happened", then "Run again". → The cause shows in place, then Run checks now opens with the same suite and judge.
160. **OBS-Q-15** On a running job, click Cancel. → A "Stop checks" confirm opens. On a finished job, the bin icon opens "Delete this check job?". Keep it closes both.
161. **OBS-Q-12** Open Check files. → /more/experiments/artifacts: a read-only list (purpose, belongs to, type, size, a shortened fingerprint, status), or "No check files yet".
162. **OBS-Q-13** Open Human reviews. → /more/experiments/reviews. Record review stays disabled with "Add your owner approval ID to record a review" until that field is filled. Recording gives "Recording…", the toast "Review recorded." and a new row on top.
163. **OBS-Q-14** Open Judge qualification, qualify a judge, then click Revoke on it. → "Qualifying…", a toast and a history row, then a dialog "Stop trusting this judge?".
164. **OBS-Q-20** Click "New experiment". → /more/experiments/new. With fewer than 2 versions, Create shows an error. "Add version" adds a card (up to 16).
165. **OBS-Q-21** Click Remove on a version. → An inline confirm with "Remove version" / "Keep it". Remove version removes the card and shows a toast.
166. **OBS-Q-20** Create the experiment. → "Creating…", then /more/experiments/list with a toast and the new experiment.
167. **OBS-Q-23** Open Experiments. → /more/experiments/list (or "No experiments yet"). "New experiment" opens the form.
168. **OBS-Q-24** Open Baselines. → /more/experiments/baselines with "A baseline is a known-good version. Only baselines in use can be compared against.", rows with a "Candidate" or "In use" + "Locked" pill, a secondary "Make baseline…" per row and one primary "New candidate" (or "No baselines yet").
169. **OBS-Q-22** Click "New candidate". → /more/experiments/baselines/new. With no experiment: "Create an experiment first" plus New experiment. Creating with no run ticked: "Pick at least one check run".
170. **OBS-Q-22** Create a valid candidate. → Back on Baselines with a toast and the candidate listed.
171. **OBS-Q-25** Click "Make baseline…" on a candidate. → A dialog 'Make "<name>" the baseline?' with "New checks will be compared with this version.", "You can't undo this.", "Results already saved stay as they are." and "Stored: Until you delete it in Storage and cleanup". The button stays off until you type "make baseline".
172. **OBS-Q-25** Type "make baseline" and confirm **(local demo only)**. → "Making baseline…", a toast, and the row now shows "In use" + "Locked".
173. **OBS-Q-26** Open Compare with baseline. → /more/experiments/compare (or "No baseline to compare with yet" plus Go to Baselines). Compare shows "Comparing…", then a result card with an "Exact versions used" disclosure.
174. **OBS-Q-26** Click "Find the likely cause". → The regression detail opens with Likely cause loaded.
175. **OBS-Q-27** Open Regressions. → A list with a detail showing ranked likely causes, or "Not enough evidence to name a cause" (or "No regressions yet"). Clicking a row swaps the detail. There is a link back to Quality › Got worse.
176. **OBS-Q-28** Open History. → Rows are newest first, and "Advanced: exact versions per experiment version" opens in place (or "No history yet").
177. **OBS-Q-16** Open `O/more/storage` and click "Clean up quality data". → The Quality check data section with "Delete older check data" and "Delete all check data".
178. **OBS-Q-16** Click "Delete all check data". → A dialog that asks you to type "delete all check data". Click Cancel and nothing is deleted.

## I. More

179. **OBS-M-01** Open `O/more`. → "More" with "Tools for digging deeper and setting things up. You rarely need these day to day." and 7 cards, each with a "Was: …" line: Activity charts, Compare two runs, Experiments and baselines, Alerts and dashboards, Parts of Aura, Automations, Storage and cleanup.
180. **OBS-M-01** Click each card in turn (use Back between them). → /more/charts, /more/compare, /more/experiments, /more/alerts, /more/parts, /more/automations, /more/storage.
181. **OBS-M-01** Read the footer. → "Old links still work: each old page opens its new home here, in Problems or in Quality."
182. **OBS-M-02** Open Parts of Aura. → "The pieces Aura is made of, which version is running and how each one is doing. Parts with trouble are listed first.", then the counts All parts / Working well / Having trouble / No recent activity / No description / Out of date.
183. **OBS-M-02** Check the list. → Each row shows a plain name, uses · % failed · slow end, a version and a status, with trouble first. Hovering over a name shows the full name and ID. Parts seen only in use show "No details". With many parts: "Showing 10 of N" and "Show 10 more".
184. **OBS-M-03** Type in Search, then try each Show option (All parts / Has a description / Seen in use only / Description missing). → The list filters as you type and the count updates.
185. **OBS-M-03** Search for "zzzz". → "No parts match" with Clear, which brings back the full list.
186. **OBS-M-04** Click Open on a part. → /more/parts/<id>/<version>. On desktop it opens as a side panel with the plain name as heading, recent outcomes and definition. The exact ID is only under Advanced.
187. **OBS-M-04** Change the version menu, then click Close. → The panel reloads and the address changes. On Close you are back on the list, with focus on that part's Open button.
188. **OBS-M-05** In the part detail, look at "Uses" and "Used by". → Cards read like "<Part> · version x.y.z". Clicking one opens that part's detail. "All connections (n)" opens a table that scrolls inside its box.
189. **OBS-M-06** Open Automations. → "How workflows ran across all of Aura: steps, waits and failures. Stuck or failed runs also show in Problems.", then a Period choice and the tiles Steps recorded / Failed / Late to resume / Runs you can open. The "Weekly order check" run from setup is counted.
190. **OBS-M-06** Look for the honest gaps. → Error messages read "Not collected yet". Which workflow a run belongs to reads "Not tracked yet", with a link to Aura's Workflows page.
191. **OBS-M-06** Click "Open run", go back, then click "Open steps". → /problems/<run> (Details), then /problems/<run>/steps.
192. **OBS-M-06** Click the link to Aura › Workflows. → Aura's /workflows opens in a new tab, listing "Weekly order check" and "Trip packing nudge".
193. **OBS-M-07** Click Last hour, Last 24 hours, Last 7 days and Last 30 days. → Each reloads, and the range line updates (for example "19 Nov 10:00 – 26 Nov 10:00 · a point every 6 hours"). A period with no runs shows "No workflow runs in this period" plus "Show last 7 days".
194. **OBS-M-07** Click "Pick dates…", choose more than 31 days and click Show. → A period error. Cancel keeps the current period.
195. **OBS-M-08** Open Activity charts. → "How busy and how fast Aura has been. Pick an area, then change what the chart shows.", "Saved views", "Save view", the area chips (Everything / Models / Waiting in line / Finding documents / Tools / Memory / Automations), a summary of the chart in words, and "Change".
196. **OBS-M-08** Click the Models chip. → The chart reloads with that area's default measurement. A period with no data says "No measurements in this period" (not a zero line).
197. **OBS-M-09** Click "Change". → A side sheet with What to measure / Split into lines by / Period, and Advanced ("Value per point", "One point every"). Nothing reloads while you choose.
198. **OBS-M-09** Click Show. → The sheet closes, the chart reloads and the summary updates. In the sheet, Reset restores the defaults and keeps it open, and Escape closes it with no change.
199. **OBS-M-10** Click "Save view", name it "Trip check" and save. → The toast 'Saved "Trip check" · Use in a dashboard'. The dialog offered only what can be saved, and said that grouping and area aren't saved.
200. **OBS-M-10** Open Saved views (/more/charts/saved). → "Trip check" is listed, and the page says rename and delete aren't available. "Use in a dashboard" opens New dashboard with that view chosen.
201. **OBS-M-11** Open Alerts and dashboards. → "Build your own dashboards, see which alerts you paused and keep notes. Live alerts and incidents are in Problems.", the tabs Dashboards / Quiet periods / Notes with counts, a card that links to live alerts and incidents in Problems, and alert rules shown as "Not available yet".
202. **OBS-M-14** Click the live alerts card. → /problems/alerts opens, the same screen as section C, not a second copy.
203. **OBS-M-12** On Dashboards. → "Your dashboards" and "Ready-made dashboards" ("Come with Aura and can't be changed": Aura health, Recent runs, Quality drops). The only extra-panels note reads "More panels: Not available yet".
204. **OBS-M-12** Click "New dashboard", choose the "Trip check" view and create it. → Toast 'Dashboard "<name>" created · Open it' and a new row. With no saved views, the dialog links to Activity charts instead.
205. **OBS-M-13** Open the "Aura health" ready-made dashboard. → /more/alerts/dashboards/<id> with its panels. A panel with no data says so and has no retry.
206. **OBS-M-13** In a runs panel, click "Open run" (and "Open steps" where shown). → The run page (or its Steps tab) opens. "Back" returns to Alerts and dashboards.
207. **OBS-M-15** Open Quiet periods. → "Alerts you paused. Aura still records them, it just doesn't warn you. To pause an alert, use Pause on it in Problems › Alerts." and a table What's paused / Covers / Why / Status / Actions (or "No quiet periods"). The alert you muted in C is listed.
208. **OBS-M-17** Click Clear on that row, then Cancel. → The dialog closes and focus returns to Clear. Click Clear again and confirm. → The dialog closes, a toast appears and the row shows it was cleared.
209. **OBS-M-18** Open Notes. → "Add a note" with "Write down what you found, so you remember next time. Notes stay in the Observatory." and "What is it about?" (A run / A release / An experiment / A quality drop / An incident).
210. **OBS-M-18** Choose "A run", pick a run in "Which one?" (typing searches it) and save the note "Checked the Trip scout reply". → Toast "Note saved", and the note is on top. Advanced shows the exact ID and version, read-only.
211. **OBS-M-17** Delete that note and confirm. → A confirm dialog, then the note is removed and a toast appears.
212. **OBS-M-16** Open `O/problems/incidents` and compare it with section C. → There is one incident screen, and moving an incident uses the same dialog and toasts. There is no separate More version.
213. **OBS-M-19** Open Storage and cleanup. → "The Observatory keeps every record until you delete it. Deleting frees space but can't be undone.", then "N records stored", "What's always kept" (a tooltip lists what is never deleted), Delete older records, Delete everything, and a "Quality check data" card with "Clean up quality data".
214. **OBS-M-19** Pick a date under "Delete records from before". → A line shows your time zone and the matching UTC time.
215. **OBS-M-20** Click "Delete older records…". → Dialog "Delete records from before <date>?" with Cancel focused. "Delete records" stays off ("Type DELETE first") until you type DELETE.
216. **OBS-M-20** Press Escape. → It closes and nothing is deleted. Click "Delete all records…". → "Delete all N records?" needs "DELETE EVERYTHING" typed. Click Cancel.
217. **OBS-M-20** **(local demo only)** Delete records older than last week. → The dialog closes, the page shows "Deleting…", then a result card with what was deleted.

## J. Old links and Page not found

218. **OBS-H-12** Open `O/overview`. → /health opens with no message.
219. **OBS-H-12** Open `O/runs`. → /problems opens (the Failed tab, with "See all runs").
220. **OBS-H-12** Open `O/trace`. → It lands in Problems (the run's Steps when a run is given, otherwise the Problems list).
221. **OBS-H-12** Open `O/compare`. → /more/compare opens.
222. **OBS-M-21** Open `O/evaluations`. → /quality opens.
223. **OBS-M-21** Open `O/experiments`. → /more/experiments opens.
224. **OBS-M-21** Open `O/components`. → /more/parts opens.
225. **OBS-M-21** Open `O/workflows`. → /more/automations opens.
226. **OBS-M-21** Open `O/analytics`. → /more/charts opens.
227. **OBS-M-21** Open `O/operations`. → /problems/alerts opens.
228. **OBS-M-21** Open `O/retention`. → /more/storage opens.
229. **OBS-H-12** Open `O/observatory/timeline`. → "We can't find that page" with a plain explanation, "Go to Health", the address you asked for, and no tab highlighted (desktop and bottom bar). See conflict 1 for the two drawn versions.
230. **OBS-M-21** On that page, click "Go to Health", go back, then click the second button ("See all runs" or "Open More") and a row in the "It moved" table if shown. → /health, /problems/all or /more, then that row's page.

## K. Cross-cutting checks

### 375 px wide (set the window or the browser's device view to 375 × 812)

231. **OBS-H-03** Open Health, Problems, Quality, More, a run page, /more/charts and /more/storage. → On none of them can the page be dragged sideways, and the side gutters are about 16 px.
232. **OBS-H-03** Look at the bottom bar. → Health / Problems / Quality / More, the active tab highlighted, a dot or count on Problems, and the last content not hidden behind the bar.
233. **OBS-H-01** Look at the header at 375. → The brand, Refresh and "O" fit. The subtitle and "Updated" are hidden, and nothing runs past the edge.
234. **OBS-H-11** Tap "O". → The account menu opens as a bottom sheet. Swipe down or press Escape and it closes.
235. **OBS-H-15** On Health. → The Today tiles stack in one column.
236. **OBS-P-01** On Problems. → The tab strip scrolls sideways inside itself, and every tab can be reached.
237. **OBS-M-11** On Alerts and dashboards. → The tabs become a "Show" picker with Dashboards (N) / Quiet periods (N) / Notes (N).
238. **OBS-Q-19** On Experiments and baselines. → The left list becomes a "Section" picker.
239. **OBS-Q-02** On Quality, tap a Got worse row. → The what-changed panel opens directly under that row, before the next row.
240. **OBS-M-06** On Automations. → The tables become card lists.
241. **OBS-M-04** Open a part. → The detail fills the screen with a "Parts of Aura" back link.
242. **OBS-P-08** Open "Open an incident" (and Run checks now, and a cleanup confirm). → Each opens as a bottom sheet with its buttons visible and nothing cut off.

### Light and dark

243. **OBS-H-11** In the account menu, switch to Dark, then visit every tab, a run page, a dialog and More › Storage. → The backgrounds are dark everywhere, with no white boxes, white strips or light-only colours left over.
244. **OBS-H-13** In both themes, look at the verdict, status pills (Failed, Slow, Firing, Muted, In use) and the Met / Not met words. → All are easy to read. Status is never shown by colour alone (there is always a word).
245. **OBS-P-25** In Dark, look at the compare bars, Health usage bars and Activity charts. → The bars and lines stand out from the background, and the labels can be read.
246. **OBS-H-11** Choose Auto, then switch Windows between light and dark mode. → The Observatory follows Windows.
247. **OBS-P-16** Open a dialog in each theme. → The page behind is dimmed, and the dialog stands out with readable text and buttons.

### Keyboard only (unplug or ignore the mouse)

248. **OBS-H-01** Load Health and press Tab once. → "Skip to content" appears. Press Enter and focus jumps to the page heading.
249. **OBS-H-01** Keep pressing Tab through the header. → Order: brand, Health, Problems, Quality, More, Refresh, "O", then the page. A clear blue focus ring shows on each item.
250. **OBS-P-01** Tab into the Failed/Slow/Alerts/Incidents tabs and press the Left and Right arrows. → Focus moves between the tabs, and the selected tab and its content follow. Tab then moves into the list.
251. **OBS-P-12** On a run page, use the arrow keys in What happened / Steps / Details. → The same behaviour as above.
252. **OBS-H-14** Focus "Based on 4 checks" and press Enter, then Escape. → It opens, then closes, and focus stays on the toggle.
253. **OBS-H-11** Focus "O" and press Enter. → The menu opens with focus inside it. Tab or the arrow keys reach Auto / Light / Dark, Open Aura and Sign out. Escape closes it and focus returns to "O".
254. **OBS-P-06** Open Acknowledge with Enter and choose a reason with the arrow keys. → Escape cancels, and Enter on Acknowledge saves.
255. **OBS-P-08** Open "Open an incident" with Enter. → Focus moves into the dialog and Tab stays inside it. Escape closes it and focus returns to "Open an incident".
256. **OBS-P-16** Open "Delete captured content", and separately "Delete older records…" (**OBS-M-20**). → Cancel has focus first. Escape closes, and nothing is deleted.
257. **OBS-Q-06** Open Run checks now with Enter, then press Escape. → It closes and focus is back on "Run checks now".
258. **OBS-P-24** In the A and B pickers, type part of a chat title, use the arrows and press Enter. → A run is picked, and Compare can be reached and pressed with Enter.
259. **OBS-P-11** Open Filters, change something and press Escape. → The panel closes without applying, and focus returns to Filters.

### Reduced motion (Windows Settings › Accessibility › Visual effects › Animation effects: Off)

260. **OBS-H-04** Reload while signed out, then sign in. → The "Checking your session…" spinner does not spin (or barely moves).
261. **OBS-H-22** Reload Health and Problems. → Skeletons do not shimmer.
262. **OBS-P-06** Acknowledge an alert, then open the account menu and a dialog (**OBS-H-11**, **OBS-P-08**). → The toast, menu, sheet and dialog appear without sliding or bouncing (at most a short fade).

### Screen reader (Narrator: Windows + Ctrl + Enter)

263. **OBS-H-01** Move to the "O" button. → It is read as an account menu button that opens a menu, not just "O".
264. **OBS-H-01** Move to the Problems tab. → The count is read with meaning (for example "Problems, 3"), and the current tab is announced as selected.
265. **OBS-H-02** At 375 px, move to a short status badge (if one shows, for example "Offline"). → The full wording is read ("Disconnected").
266. **OBS-H-14** Read the explainer. → Each rule is read with its value and Met / Not met / Unknown.
267. **OBS-H-17** Move to the usage chart. → It has a text alternative, and "Show as table" reads every day's value.
268. **OBS-H-20** Move to the history trend. → The bars have a list that reads every value.
269. **OBS-H-22** Reload a page and listen while it loads. → It announces "Loading …", not silence or a list of empty boxes.
270. **OBS-P-06** Acknowledge an alert. → "Alert acknowledged" is read out without moving focus.
271. **OBS-H-06** Sign out. → "You are signed out of the Observatory." is announced.
272. **OBS-Q-15** Open any confirm dialog. → The dialog is announced by its heading (for example "Delete this check job?").
273. **OBS-P-18** Move to the icon-only buttons (Copy next to Run ID, the bin icons, Close (x)). → Each one says what it does.

## L. Forced states

Some of these you can force yourself (DevTools › Network › Offline, or a second tab). A step marked *(setup)* needs a developer to break or fake a service. Skip it if that isn't possible and write "not reproducible". Check what you see against the `W2ObsHStates…` / `W2ObsQStatesQuality` boards.

274. **OBS-H-09** *(setup)* Make sign-out fail, then choose "Sign out" in the "O" menu. → "Your session may still be active on this device. Try signing out again." with "Try sign-out again" and "Sign in as owner".
275. **OBS-H-09** Click "Try sign-out again". → It shows "Signing out…" and is disabled, then the signed-out card from OBS-H-06.
276. **OBS-H-10** *(setup)* Stop the identity service, then open `O/health`. → "Owner sign-in isn't available right now" with "Check session again" and "Sign in as owner". No tabs.
277. **OBS-H-10** Start the identity service again and click "Check session again". → "Checking…", then the Health page with its tabs.
278. **OBS-H-21** On Health, turn DevTools Offline on. → The disconnected banner with "Reconnect live updates", and the verdict switches to "Can't check right now". At 375 px the banner is the only Reconnect control.
279. **OBS-H-21** Turn Offline off and click "Reconnect live updates". → The banner clears and a toast reads "Live updates are back. Numbers updated <time>."
280. **OBS-H-21** *(setup)* Make the numbers stale. → Banner "Showing the last known numbers, from <time>".
281. **OBS-H-21** *(setup)* Make some parts fail to refresh. → Banner "Some numbers couldn't be refreshed" with the list of failed parts (a long list wraps, no sideways scroll) and "Try again". Repeat on another tab: the banner shows there too.
282. **OBS-Q-17** *(setup)* On Quality, make part of the data fail. → Warning banner with "Retry all". With many failed parts it says e.g. "5 parts" with a "Retry one part" disclosure, and parts use plain names (check results, scores, test question sets). Retry one part reloads only that part.
283. **OBS-Q-17** *(setup)* Make the server refuse the history. → Red banner with "Retry history". Click it → "Retrying history…".
284. **OBS-Q-17** On Quality, turn DevTools Offline on, then off and click Retry. → "Live updates paused", then it reconnects and the banner hides.
285. **OBS-Q-17** *(setup)* Stop the AI judge provider, then make the numbers stale. → "The AI judge isn't running" + "Try again"; then "Some numbers may be out of date" + "Refresh".
286. **OBS-Q-17** Sign out in a second tab, then click Refresh on Quality and on More › Experiments and baselines. → "Your session ended" + "Sign in" on both.

## M. Not checkable by a tester (check on the states boards instead)

These states need a backend that is broken, slow or offline, so they are not in the numbered steps: the Connecting / Numbers are old / Disconnected / Can't check badges (OBS-H-02); the Can't check right now verdict error cell (OBS-H-13); Observatory unavailable (OBS-H-22 error); the error and "still loading" cells of every row; unavailable or stale evidence (OBS-P-17); comparison errors (OBS-P-25); and Make baseline "We're not sure it worked" / Retry safely (OBS-Q-25). If you happen to see one, check that it matches its `W2Obs…States…` board, then write it down.

## Known design conflicts (report which version shipped)

1. **Not found:** OBS-H-12 draws "We can't find that page" with "Go to Health" and "See all runs". OBS-M-21 draws the same title with "The link may be old or mistyped. Nothing is wrong with Aura.", "Go to Health", "Open More" and an "It moved" table. There should be only one.
2. **Muting alerts:** Problems says "Mute" and "Unmute in More" (OBS-P-05/06). More says "Pause", with the reason in the confirm dialog (OBS-M-14/15/17). There should be one wording.
3. **Incident states:** Problems uses "Worked around" and makes only Close final with no reopen (OBS-P-07/09). More uses "Contained", "Back to Open" and "Reopen" (OBS-M-16). There should be one version.
4. **Run not found:** the shared rule and OBS-P-22 say "We can't find this run". The OBS-H-12 board says "We can't find that run". Either is a pass. Report which one shipped.
5. **Theme option:** the Observatory menu board says "Auto". The design summary's wording rule says "Automatic". Report which one shipped.
