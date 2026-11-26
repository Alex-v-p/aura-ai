# Library: Phase 2 browser test checklist

Area: Library, with three tabs: Files (`/documents`), Research (`/research`) and Made by Aura (`/artifacts`). Coverage rows FILE-00 to FILE-12, RES-01 to RES-17 and MADE-01 to MADE-09. Design sources: [`../coverage.md`](../coverage.md), [`../design-summary.md`](../design-summary.md), boards `canvas/aura/Files*.dc.html`, `Research*.dc.html`, `MadeByAura*.dc.html` and `canvas/aura/W2Lib*.dc.html` (where each action leads: `W2LibFlows.dc.html`).

**Before you start**
- Open http://aura.localhost:4200/documents, signed in as the owner, on the local stack with demo data loaded.
- The demo data is not the same as the canvas examples ("Rental contract.pdf", "Heat pumps vs gas boilers"). Check the **copy pattern, layout and destination**, not the example names.
- Keep a few small test files on your computer: one PDF, one Word (.docx), one Markdown (.md), one empty .txt, one video (.mov or .mp4) and, if you can, a password-protected PDF. Delete only files you uploaded yourself, never the demo files.
- Research needs web research turned on. If no research exists yet, start one in RES-02 first (Quick takes about 2 minutes).
- **Forcing states:** "Go offline" = browser DevTools › Network › Offline (or turn off Wi-Fi). "Slow load" = DevTools › Network › Slow 3G. A step marked *(setup)* needs a developer to stop a service or fake a response. Skip it if that isn't possible and write "not reproducible".
- **Copy rule:** where coverage.md and the boards differ, the board copy wins (design-summary §6a). Example: signed out reads "Your session ended" / **Sign in again**, and not found reads "We can't find this …" / **Back to …**.
- Mark each check **Pass**, **Fail** (add a screenshot and what you saw), or **Skip** (say why).

## FILE-00 · Library shell and tabs

1. [FILE-00] Clear site data, then click **Library** in the sidebar → opens Files (/documents). The header reads "Library" / "Your files, research reports and things Aura made for you.", with tabs Files · Research · Made by Aura and Files underlined.
2. [FILE-00] Click the **Research** tab → URL /research, Research underlined, and the header button reads **New research**.
3. [FILE-00] Click the **Made by Aura** tab → URL /artifacts, and the header button reads **New research**.
4. [FILE-00] Go to Today, then click **Library** again → it opens Made by Aura, the last tab you used.
5. [FILE-00] On Files, click the header **Upload files** → your computer's file picker opens.
6. [FILE-00] On Made by Aura, click **New research** → /research opens with the cursor in the question box.

## FILE-01 · Files list

7. [FILE-01] Open /documents → you see a drop zone, "Your files" with a count, a search box, type chips and the hint 'Aura can search and use a file in chat once it shows "Ready".'
8. [FILE-01] Look at the table → columns Name, Type, Size, Added, Status. Each row has a type badge (PDF, DOC, MD, TXT) and a status pill (Ready, Reading…, Couldn't read this file).
9. [FILE-01] Reload with Slow 3G → the header and tabs stay, and the table shows row-shaped skeletons. After about 8 s it adds "Still loading…".
10. [FILE-01] With more files than fit on one page → "Show N more files" appears at the bottom. Click it → more rows are added in place, with no jump to the top.
11. [FILE-01] Upload a file with a very long name → the name wraps on whole words, never in the middle of a word.
12. [FILE-01] Click a file name → the file detail opens as a drawer beside the list, and the URL becomes /documents/:id.
13. [FILE-01] Go offline and reload → "We couldn't load your files" + **Try again**. Go back online and click Try again → the list loads.
14. [FILE-01] *(setup)* Next page fails → "We couldn't load more files." + **Try again**, and the rows already shown stay.
15. [FILE-01] *(setup)* Account with no files → "No files yet" + **Upload your first file** (opens the file picker), in a neutral tone with no red. The drop zone stays visible.
16. [FILE-01] *(setup)* No access → "You don't have access to these files", with no Try again.

## FILE-02 · Upload drop zone

17. [FILE-02] Look at the drop zone → "Drop files here, or choose from your device" and "PDF, Word (DOCX), Markdown or plain text · up to 100 MB each".
18. [FILE-02] Drag 3 test files over the box without letting go → the box highlights and reads "Drop to add 3 files" / "Let go anywhere in this box."
19. [FILE-02] Drop them → rows appear in an Uploads queue, then a toast "3 files added." + **Show them**. Click Show them → the page scrolls to the new rows in the list.
20. [FILE-02] Click **choose from your device** → the file picker opens.
21. [FILE-02] Drop the video file → a row with a neutral (grey, not red) MOV badge reads "Can't add this file" / "Aura can read PDF, Word (DOCX), Markdown and plain text files." + **Remove**.
22. [FILE-02] Click **Remove** on that row → the row disappears and nothing new shows in Your files.
23. [FILE-02] Drop the empty .txt → the row reads "This file is empty, so there's nothing to read." + Remove.
24. [FILE-02] *(optional, file over 100 MB)* Drop it → "This file is N MB. Files can be up to 100 MB." Nothing uploads.

## FILE-03 · Upload queue and progress

25. [FILE-03] Upload a PDF of a few MB on Slow 3G → the queue header reads "Uploads · X of Y done" / "You can keep working while files upload.", and the row shows "N% uploaded", a filling bar, an **Uploading** pill and **Cancel upload**.
26. [FILE-03] Keep watching → the row goes from "Starting" to "Uploading", "Waiting" ("uploaded, waiting its turn to be read") and "Reading…" (moving bar, no %), then "Ready" + **Open**.
27. [FILE-03] Click **Open** on a Ready row → that file's detail drawer opens.
28. [FILE-03] Start another upload and click **Cancel upload** → the row reads "upload canceled" with a **Canceled** pill and **Remove**. Remove takes the row away.
29. [FILE-03] Upload a file you already uploaded → "you already have this file, so nothing new was added" / **Already in your library** + **Open it**, which opens the existing file's drawer.
30. [FILE-03] Go offline in the middle of an upload → **Upload failed** / "the upload was interrupted. Check your connection and try again." + **Retry upload** and **Remove**.
31. [FILE-03] Go online and click **Retry upload** → the upload restarts from 0% and finishes.
32. [FILE-03] Upload a password-protected PDF → after Reading… the row reads "Couldn't read this file" with **Delete** (no Try reading again). Delete opens the delete dialog (FILE-08).
33. [FILE-03] Upload 8 or more files at once → the rows stack, long names end in "…" (full name on hover), and "Show N more uploads" appears.

## FILE-04 · Search your files

34. [FILE-04] Type a word you know is in one of the Ready demo files into **Search your files** → "Searching your library…" shows briefly, then "N matches for "word" in M files" + **Clear search**.
35. [FILE-04] Look at a result → type badge, file name, a locator ("Page 1" or "Section: …") and an excerpt of at most 2 lines with the word highlighted.
36. [FILE-04] Scroll to the end of the results → "Only files that show "Ready" can be searched. Showing the best 20 matches."
37. [FILE-04] Click a result → the drawer of that same file opens.
38. [FILE-04] Search for "zzqqxx" → "No files match …" + **Clear search**. Click it → the full list returns.
39. [FILE-04] Go offline and search → "Search isn't working right now" + **Try again**. Go online and click it → the search runs again.

## FILE-05 · File type chips

40. [FILE-05] Look at the chips → All · PDF · Word · Markdown · Text, with All selected.
41. [FILE-05] Click **PDF** → only PDF rows stay and the count updates. Click **All** → all rows return.
42. [FILE-05] Pick a type you have no files of → "Nothing matches this filter" + **Clear filter**, which brings back All.

## FILE-06 · File detail

43. [FILE-06] Open a Ready file → the drawer shows FILE, a type badge, the name, a **Ready** pill, "Searchable in chat", then Type / Size / Added (full date and time).
44. [FILE-06] Below that → the "Text Aura read" section, then **Use in chat**, **Download**, **Delete** and the line "Deleting removes the file and its text from Aura for good. We'll ask you to confirm."
45. [FILE-06] Click **Advanced** → it expands to show Characters read, Searchable sections and Last updated.
46. [FILE-06] Click **Use in chat** → a new chat opens with the file already attached in the message box.
47. [FILE-06] Go back to the file and click **Download** → the browser saves the original file.
48. [FILE-06] Click **×** → the drawer closes and the URL returns to /documents. Browser Back from a drawer also returns to the list.
49. [FILE-06] Reload a /documents/:id link on Slow 3G → a detail skeleton shows, then the file.
50. [FILE-06] Open a file, then go offline and reload → "File details are unavailable" + **Try again**.
51. [FILE-06] *(setup)* Download fails → an error banner inside the drawer, and the rest of the drawer stays usable.
52. [FILE-06] *(setup)* Shared file → "You don't have permission to view this file" with no retry, or the file opens without Delete.

## FILE-07 · Text Aura read (preview)

53. [FILE-07] On a Ready file → "Text Aura read" shows a "First page" label and plain text. A long text scrolls inside its own box, not the page.
54. [FILE-07] On a long file → a note says only the first 20,000 characters are shown.
55. [FILE-07] On a file with no text → "A preview isn't available for this file". *(setup)* If the preview fails → "The preview couldn't be loaded".

## FILE-08 · Delete file? dialog

56. [FILE-08] On a test file you uploaded, click **Delete** → a dialog: 'Delete "<file name>"?', "Aura removes the file and the text it read from it. It won't show up in search or chats anymore. You can't undo this.", "Tip: Download it first if you want to keep a copy."
57. [FILE-08] Check the buttons → **Cancel** first, then a red **Delete permanently**.
58. [FILE-08] Click **Cancel** → the dialog closes and focus is back on Delete. Open it again and press **Esc** → same result.
59. [FILE-08] Upload a file with a very long name and open its delete dialog → the title wraps and nothing spills out of the dialog.
60. [FILE-08] Click **Delete permanently** → it reads "Deleting…" and both buttons are disabled.
61. [FILE-08] *(setup)* Delete fails → an inline error in the dialog ("changed in another tab" or "service isn't available"), and the dialog stays open.

## FILE-09 · File being deleted

62. [FILE-09] Right after Delete permanently → the drawer reads "Deleting this file" / "It's no longer searchable or downloadable. Aura is removing the text it read; this usually takes a few seconds. You can leave this page." + **Back to Files**.
63. [FILE-09] Look at the list → that row is dimmed with a **Deleting…** pill.
64. [FILE-09] Wait a few seconds → the row disappears and a toast reads "File deleted."
65. [FILE-09] Click **Back to Files** → /documents.
66. [FILE-09] *(setup)* Delete fails → "We couldn't delete this file" + **Try again**.

## FILE-10 · Couldn't read this file

67. [FILE-10] *(setup: retryable read failure)* Open the file → **Couldn't read this file** / "Not searchable", "Aura stopped reading this file before it finished", "Aura's reader was busy and gave up partway. Nothing is wrong with your file, so trying again usually works."
68. [FILE-10] Same file → **Try reading again** is the only primary button (the header Upload files is secondary), a "What you can do" list shows, and Advanced shows Reason code / Can retry: Yes / Last attempt.
69. [FILE-10] Click **Try reading again** → the status reads "Reading…" and then "Ready". The list row offers the same Try reading again and Delete.
70. [FILE-10] On the password-protected PDF → the reason explains why, there is no Try reading again, and **Delete** opens the delete dialog.

## FILE-11 · File not found

71. [FILE-11] Open http://aura.localhost:4200/documents/not-a-real-file → "We can't find this file" / "It may have been deleted, or the link is wrong." + **Back to Files**.
72. [FILE-11] Click **Back to Files** → /documents. Opening the link of a file you deleted shows the same message.

## FILE-12 · Files: session ended

73. [FILE-12] Open /documents in two tabs. Sign out in tab 2, then click the Files tab in tab 1 → the sidebar shows signed-out (no New chat, recents or counts), with the card "Your session ended" / "Sign in again to see your files. Nothing was changed." + one **Sign in again** button and "You'll come back to this page after signing in."
74. [FILE-12] Click **Sign in again** and sign in → you come back to /documents.

## RES-01 · Research home

75. [RES-01] Open /research → a "Start research" card ("Aura searches the web, reads the best sources and writes you a report with links."), then "Your research" + **See in Tasks**.
76. [RES-01] Scroll down and click the header **New research** → the page scrolls to the start box and the cursor is in the question box.
77. [RES-01] Click **See in Tasks** → /tasks.
78. [RES-01] Click a research row → its report opens in a drawer (/research/:id).
79. [RES-01] With many past research items → **Show older research** at the bottom adds more rows in place.
80. [RES-01] *(setup)* No research yet → "No research yet" / "Ask a question above. Aura searches the web, reads the best sources and writes a short report with links. It usually takes 2 to 15 minutes." and three steps: "1 · Ask", "2 · Aura reads", "3 · You get a report".
81. [RES-01] Go offline and reload → "Research options didn't load" + **Try again**, which reloads the start box.

## RES-02 · Start research form

82. [RES-02] Look at the empty form → "What do you want to know?", **Start research** disabled with "Type a question to start.", and **Discard draft**.
83. [RES-02] Look at "How thorough?" → Quick "About 2 min · 5 sources", Standard "About 5 min · 12 sources · recommended" (selected), Deep "About 15 min · 30 sources". Click Quick → Quick is selected.
84. [RES-02] Paste about 1,900 characters → a counter appears (from 1,800), and typing stops at 2,000.
85. [RES-02] Type a question and click **Discard draft** → the question, depth and Advanced reset, with no confirm.
86. [RES-02] Type "Best waterproof jackets for cycling in winter", pick Quick and click **Start research** → "Starting…", then the running detail (/research/:id) and a toast "Research started." + **See in Tasks**.
87. [RES-02] Type a question, go offline and click Start → "Aura couldn't start this research" and the question is still in the box. Go online and click **Try again** → it starts.

## RES-03 · Advanced: sites, starting links, limits

88. [RES-03] Click **Advanced** "Sites, starting links and limits" → it expands with "Let Aura decide how far to go (it stops when it has enough)", "Only search these sites" ("Separate with commas. Leave empty to search the whole web."), "Start from these links" and five limits (Time limit, Sources to read, Web searches, Pages opened in a browser, AI thinking steps).
89. [RES-03] Tick **Let Aura decide** → the limit fields hide. Untick it → they come back.
90. [RES-03] Enter "http://example.com" as a link, Sources 99 with Standard, and Web searches 0 → the errors read "Use a public link that starts with https://", "Can't be more than 30 for Standard." and "Needs to be at least 1.", and next to Start: "Fix 3 fields in Advanced to start."
91. [RES-03] Click **Edit my defaults** → the "Your defaults" panel opens.

## RES-04 · Your defaults

92. [RES-04] Look at the panel → "Your defaults" / "Used every time you pick Quick, Standard or Deep. You can go lower than the maximum your Aura allows, not higher." and a table of 3 depths × 5 limits, each with a "max" hint (Standard: 15 min, 30 sources, 40 searches, 10 pages, 60 thinking steps).
93. [RES-04] Lower one value and click **Save defaults** → "Saving…", then "Saved" next to the button.
94. [RES-04] Enter a value above its max and save → "Fix the highlighted fields", with that field marked.
95. [RES-04] Click **Hide** → the panel collapses.

## RES-05 · Your research list

96. [RES-05] Look at the rows → each has a title, a line with depth · date · sources (or a reason), and a status pill: Running, Finished, Partly done or Didn't finish.
97. [RES-05] Check each row's actions → Running: **Stop**. Partly done: **Keep going (once)** + **Open partial report**. Didn't finish: **Try again** + **Delete**. Finished: none.
98. [RES-05] A very long question → the title ends in "…" and the full title shows on hover.
99. [RES-05] Reload with Slow 3G → row skeletons. Go offline and reload → a banner + **Try again**.
100. [RES-05] After deleting a research (RES-13) → its row shows a "Deleted research" placeholder until it is gone.

## RES-06 · Running progress

101. [RES-06] While a research runs, look at its row → steps Planning › Searching › Reading sources › Checking facts › Writing report with the current one highlighted, plus "Reading sources · N of M", "started N minutes ago" and "About N minutes left".
102. [RES-06] Open its Advanced → "Time used X of Y min", and time used plus time left adds up to the limit.
103. [RES-06] Go offline for a few seconds → "Reconnecting to live updates…". Stay offline longer → "This progress may be out of date" + **Refresh**.
104. [RES-06] Wait until it finishes → the row turns **Finished** and the detail shows the "Research finished" banner.

## RES-07 · Research report

105. [RES-07] Open a finished research → the drawer shows REPORT, a **Finished** pill, the question, "Depth · N sources · finished …", then SUMMARY, KEY FINDINGS (each with a [n] source number) and SOURCES (N).
106. [RES-07] Look at the sources → the first 5 show, then **Show all**. Click it → all sources expand in place.
107. [RES-07] Click a source link → the source site opens in a new tab and Aura stays open.
108. [RES-07] Click the **Saved to Made by Aura** card → /artifacts/:id with that report.
109. [RES-07] Back in the report, click **Ask a follow-up in chat** → a new chat opens with the report attached.
110. [RES-07] Open **Advanced** → Sources read, Web searches, Time used, Extra time used, and **Open this task in Tasks** (→ /tasks).
111. [RES-07] Click **×** → back to /research.
112. [RES-07] *(setup)* The report fails to load → "This research didn't load" + **Try again**. A research with no sources → "No sources were collected".

## RES-08 · Research finished banner

113. [RES-08] Keep a running research open until it finishes → a banner "Research finished" / "N sources, N key findings. Saved to Made by Aura."
114. [RES-08] Click **Saved to Made by Aura** in the banner → /artifacts/:id. Go back and click **×** (Dismiss) → the banner hides.

## RES-09 · Running research (detail)

115. [RES-09] Open a research right after starting it → a **Running** pill, a vertical step list (e.g. "Split into 4 questions", "N searches so far") and "No sources yet" while planning.
116. [RES-09] Keep watching → "Sources so far (N)" grows, and the newest one is marked "just added".
117. [RES-09] Read the note → "It keeps going if you leave this page. You'll find the report here and in Made by Aura when it's done." Go to Today and come back → it is still running.
118. [RES-09] Click **×** (Close) → /research, and the row is still Running.

## RES-10 · Partly done

119. [RES-10] Start a Quick research with Advanced › Sources to read = 2 → it ends **Partly done** with "Aura used all 2 sources before it was done" / "What it found so far is below, but the answer may be incomplete."
120. [RES-10] Look at the report → "What Aura found so far", the sources, and "Partial report saved to Made by Aura".
121. [RES-10] In the list, click **Open partial report** → the same partial report opens.

## RES-11 · Keep going once

122. [RES-11] Click **Keep going (once)** → the panel "Keep going once" / "Give Aura a bit more room to finish. You can do this once for each research." with How much more: A little more, More (recommended), As much as allowed, each with sources and minutes.
123. [RES-11] Open **Advanced › Set exact limits** → total fields and "Totals for the whole research, including what was already used."
124. [RES-11] Click **Keep current limit** → the panel closes and nothing changes.
125. [RES-11] Open it again, pick **A little more** and click **Keep going** → "Keeping going…", then the research runs again and a toast reads "Aura is keeping going".
126. [RES-11] When it ends again → **Keep going (once)** is no longer offered on that research.

## RES-12 · Stop this research?

127. [RES-12] Start a research and click **Stop** on its row → a dialog "Stop this research?" / "Aura stops searching now. The N sources it already read are kept, but you won't get a full report." with **Keep running** and **Stop research**.
128. [RES-12] Click **Keep running** → it closes and the research keeps running. Open it again and press **Esc** → same.
129. [RES-12] Click **Stop research** (from the detail this time) → "Stopping…", then a stopped state with the sources kept.
130. [RES-12] Open a finished research → there is no Stop button. *(setup)* Stop fails → "Aura couldn't stop it. It's still running."

## RES-13 · Delete this research?

131. [RES-13] On a research you started, click **Delete research** → "Delete this research?" / "The question, sources and excerpts are removed from Aura. You can't undo this.", a checkbox "Also delete the report saved in Made by Aura" (NEW tag) with "If you leave this off, the report stays.", then **Keep research** and **Delete research**.
132. [RES-13] Click **Keep research** → it closes. Open it again and press **Esc** → same.
133. [RES-13] Leave the checkbox off and click **Delete research** → "Deleting…", then a toast "Research deleted". Its report is still in Made by Aura.
134. [RES-13] Delete a second research of yours with the checkbox on → its report is gone from Made by Aura too.
135. [RES-13] *(setup)* Delete fails → "Deleting failed. Nothing changed."

## RES-14 · Didn't finish

136. [RES-14] Open the research you stopped in RES-12 → **Didn't finish** with a reason (stopped by you), the sources it read, and **Try again** + **Start new research**.
137. [RES-14] *(setup: search service off)* → "The web search service wasn't reachable" / "Aura stopped before it could write a report. The N sources it read are kept below."
138. [RES-14] Read the note under the buttons → "Try again starts a new research with the same question and settings. This one stays in your list until you delete it."
139. [RES-14] Click **Try again** → /research with the start box filled with the same question and settings. The old row stays in the list.
140. [RES-14] Go back to it and click **Start new research** → /research with an empty start box. Advanced on the report shows Reason, Sources read and Stopped at.

## RES-15 · Research deleted and cleanup

141. [RES-15] Right after Delete research → "Deleting this research" / "The question, sources and excerpts are already gone. Aura is finishing the cleanup. You can leave this page." + **Back to Research**. The list row reads "Deleted research · Deleting…".
142. [RES-15] When it finishes → a toast "Research deleted.", and the old link shows a "Research deleted" placeholder.
143. [RES-15] *(setup)* Cleanup fails → "Deleting didn't finish" / "The content is already hidden and can't be opened. Ask Aura to finish removing it." + **Finish deleting**. Unknown outcome → "can't confirm" + **Check again**. Advanced shows a support reference.

## RES-16 · Web research turned off

144. [RES-16] *(setup: web research off)* Open /research → a warning "Web research is turned off" / "Aura can't search the web right now, so new research can't start. Your past research is still here. The person who runs your Aura server can turn it on." + **Open Settings › Advanced**.
145. [RES-16] Same state → the start box and header New research are disabled with "Web research is turned off.", and past research still opens.
146. [RES-16] Click **Open Settings › Advanced** → /settings with the Advanced tab open.

## RES-17 · Research signed out or not found

147. [RES-17] Open http://aura.localhost:4200/research/not-a-real-id → "We can't find this research" / "It may have been deleted, or the link is wrong." + **Back to Research** (→ /research).
148. [RES-17] Repeat the two-tab sign-out from FILE-12 on /research → "Your session ended" card with **Sign in again**. After signing in you are back on /research.

## MADE-01 · Made by Aura list

149. [MADE-01] Open /artifacts → "Reports and files Aura creates for you. Each one shows where it came from.", then Type and Updated filters and a grid of cards.
150. [MADE-01] Look at a card → kind (Report, Source list, Notes or Data), title (at most 2 lines), 'Made from research "…"' or 'Made from chat "…"', and a date.
151. [MADE-01] Click a card → its detail opens in a drawer (/artifacts/:id).
152. [MADE-01] With many items → **Show more** adds cards in place.
153. [MADE-01] Reload with Slow 3G → card skeletons. Go offline and reload → a banner "We couldn't load what Aura made" + **Try again**.
154. [MADE-01] *(setup)* No items → "Things Aura makes for you show up here" + **Start research** (→ /research).
155. [MADE-01] While an item is being deleted (MADE-07) → its card shows a "Deleted item" placeholder.

## MADE-02 · Type and Updated filters

156. [MADE-02] Look at the filters → Type: All · Reports · Source lists · Notes · Data. Updated: Any time · Last 7 days · Last 30 days · Last 90 days.
157. [MADE-02] Click **Reports** → only Report cards. Add **Last 7 days** → only recent reports.
158. [MADE-02] Pick a combination with no matches → "Nothing matches these filters" + **Clear filters**, which brings back all cards.
159. [MADE-02] With more than 20 items and a filter on → "Showing matches from the 20 loaded items" + **Load more**. Load more fetches the next page and keeps the filter.

## MADE-03 · Item detail

160. [MADE-03] Open a report → MADE BY AURA, kind, title, 'Made from research "…" · updated …', Preview, **Download**, **Delete**, "Downloads as a Markdown file (N KB)." and **Advanced** "Versions, checks, cleanup".
161. [MADE-03] Click the Made from link → that research's report (/research/:id). For an item made in a chat → that chat opens.
162. [MADE-03] Click **×** → /artifacts. A very long title wraps.
163. [MADE-03] Open an item, go offline and reload → "Details are unavailable" + **Try again**.

## MADE-04 · Preview and full view

164. [MADE-04] Look at the Preview → "Showing the start ·" + **Open full**, then the rendered beginning of the report.
165. [MADE-04] Click **Open full** → a large reading dialog over the page with the whole report, ending "Complete report." + **Download**. Esc closes it.
166. [MADE-04] An item with no preview → "There's no preview for this item. Download it to open it." *(setup)* The preview fails → "The preview couldn't be loaded".
167. [MADE-04] A short report shows no cut-off note. *(setup)* Only an item over 50,000 characters shows the cut-off note.

## MADE-05 · Advanced: versions, checks, cleanup

168. [MADE-05] Open **Advanced** → Version history (newest marked "current", with View on older versions), Integrity check "Matches" / "The file is exactly what Aura saved.", Where it came from (Research, Task, Run) and Cleanup with "Nothing to clean up right now."
169. [MADE-05] Click **View** on an older version → "You're looking at an older version" / "Version 1 from … The current version is 2, from …", **Back to the current version** and **Download version 1**.
170. [MADE-05] Click **Back to the current version** → the current full view. Click the Research link → /research/:id.
171. [MADE-05] *(setup)* Integrity mismatch → "Doesn't match". Stuck cleanup → **Retry cleanup** ("Retrying cleanup…") and **Check cleanup status**.

## MADE-06 · Delete this item?

172. [MADE-06] On a report made by your own test research, click **Delete** → 'Delete "<title>"?' / "Aura removes this report and both of its versions. The research it came from stays in your Library. You can't undo this." with **Keep it** then **Delete**.
173. [MADE-06] Click **Keep it** → it closes and focus is back on Delete. Open it again and press **Esc** → same.
174. [MADE-06] Click **Delete** → "Deleting…", then the deleting state (MADE-07). *(setup)* Delete fails → "Deleting failed. Nothing changed."

## MADE-07 · Deleted item and cleanup

175. [MADE-07] Right after Delete → "Deleting this item" / "Preview and download are off. Aura is finishing the cleanup; you can leave this page." + **Back to Made by Aura**. The card reads "Deleted item · Deleting…".
176. [MADE-07] When it finishes → a toast "Deleted.", and the old link reads "This item was deleted".
177. [MADE-07] *(setup)* Unknown outcome → "Aura can't confirm the delete finished" / "The content is hidden and can't be opened. Check again before doing anything else." with **Check again** as the only primary button (header New research is secondary). Failed cleanup → "Deleting didn't finish" + **Finish deleting**. Advanced shows a support reference.
178. [MADE-07] Click **Back to Made by Aura** → /artifacts.

## MADE-08 · Download

179. [MADE-08] Click **Download** on a report → "Downloading…", then the browser saves a .md file and a toast reads 'Saved "<name>.md" to your downloads.'
180. [MADE-08] Go offline and click Download → "Download unavailable" + **Try again**. *(setup)* Corrupted file → "…didn't match what Aura saved", and nothing is saved.

## MADE-09 · Made by Aura signed out or not found

181. [MADE-09] Open http://aura.localhost:4200/artifacts/not-a-real-id → "We can't find this item" / "It may have been deleted, or the link is wrong." + **Back to Made by Aura** (→ /artifacts).
182. [MADE-09] Repeat the two-tab sign-out on /artifacts → "Your session ended" card with **Sign in again**. After signing in you are back on /artifacts.

## Cross-cutting checks

**375px width**: DevTools device toolbar at 375 × 812, or the browser pane's mobile preset.
183. [FILE-00] On /documents, /research and /artifacts there is no sideways page scroll. Swipe the Files · Research · Made by Aura strip → it scrolls sideways inside its own bar.
184. [FILE-00] The top bar shows menu, Aura, Inbox and + New chat. The menu opens the sidebar as a drawer with Library inside. Esc, the scrim or Close shuts it.
185. [FILE-01] The Files table fits or scrolls inside its own box, long names wrap, and nothing spills past the 16px edges.
186. [FILE-05] The type chips wrap onto a second line. [MADE-02] The Type and Updated chips wrap too.
187. [FILE-06] Opening a file shows a full page with a "‹ Files" back link (not a drawer). [RES-07] Research shows "‹ Research" and [MADE-03] Made by Aura shows "‹ Made by Aura".
188. [FILE-08] Delete file, [RES-12] Stop, [RES-13] Delete research and [MADE-06] Delete item open as bottom sheets with full-width buttons.
189. [FILE-02] The drop zone and upload queue rows fit. Cancel upload and Retry upload are at least 44px tall.
190. [RES-02] The three How thorough? options stack or wrap, and Start research is easy to reach.

**Light and dark**: switch the theme in the account menu (Automatic / Light / Dark), then also try Automatic with the OS theme flipped.
191. [FILE-00] In Dark, all three tabs, drawers and dialogs switch: no white boxes, no hard-coded light backgrounds, and no unreadable grey text.
192. [FILE-01] The Ready (success), Reading… (info), Couldn't read (danger), Partly done (warning, RES-05) and NEW (info, RES-13) pills are readable on their backgrounds in both themes.
193. [FILE-04] The search highlight, links (Made from, sources) and the accent primary buttons keep enough contrast in both themes.
194. [FILE-08] The dialog scrim darkens the page in both themes, and the red Delete permanently text is readable.
195. [FILE-12] The signed-out and not-found cards (FILE-11, RES-17, MADE-09) look right in Dark too.

**Keyboard only**: put the mouse away and start from the address bar.
196. [FILE-00] Tab through /documents → the order follows the screen: sidebar, Upload files, tabs, choose from your device, search, chips, table rows. Every stop shows a visible 2px focus ring.
197. [FILE-00] Focus the tab strip → Left/Right arrows move between Files, Research and Made by Aura, and only the active tab is a Tab stop.
198. [FILE-02] Press Enter on "choose from your device" → the file picker opens.
199. [FILE-06] Press Enter on a file row → the drawer opens and focus moves into it. Use in chat, Download, Delete, Advanced and × are all reachable.
200. [FILE-08] In the delete dialog, Tab stays inside the dialog, and Esc closes it with focus back on Delete. Repeat for [RES-12], [RES-13], [MADE-06] and the [MADE-04] Open full dialog.
201. [RES-02] Type a question, use arrow keys in How thorough? to pick Deep, then Tab to Start research and press Enter → it starts.
202. [RES-03] Enter/Space toggles Advanced and Let Aura decide, and an invalid field is announced when you leave it.
203. [MADE-02] The filter chips can be reached and toggled with Enter/Space, and Clear filters is reachable.

**Reduced motion**: turn off Windows Settings › Accessibility › Visual effects › Animation effects, or use DevTools › Rendering › prefers-reduced-motion.
204. [FILE-01] Skeletons don't shimmer or pulse. Drawers, dialogs and toasts appear without sliding.
205. [FILE-03] The Reading… bar and upload progress still show progress without a sweeping animation. [RES-06] Research steps change without animation.

**Screen reader**: Windows Narrator (Ctrl+Win+Enter) or NVDA.
206. [FILE-00] The tabs read as "tab, 1 of 3, selected", and the page heading reads "Library".
207. [FILE-01] Loading announces "Loading your files" once. Status pills read as words, not only as colour.
208. [FILE-02] Toasts ("3 files added.", "File deleted.", "Research started.", "Research deleted", "Saved … to your downloads.") are announced without moving focus.
209. [FILE-03] Each upload row reads its file name with its status or percent, and Cancel upload / Retry upload name the file.
210. [FILE-04] The search box has a label, and the match count ("N matches for …") is announced after searching.
211. [FILE-06] Icon-only buttons have names: drawer ×, banner Dismiss (RES-08) and the menu button.
212. [FILE-08] Dialogs read their title ('Delete "…"?', "Stop this research?") and body when they open.
213. [RES-07] Source links say they open in a new tab, and the [n] markers on findings read as source numbers.
214. [RES-03] Field errors ("Can't be more than 30 for Standard.") are read with their field.
