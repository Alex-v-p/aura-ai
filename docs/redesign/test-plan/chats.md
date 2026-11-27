# Phase 2 browser test checklist: Chats

Area: new chat, chat thread, composer, all chats list, chat details drawer, pin, save to Library. Coverage rows CHAT-01 to CHAT-32 in [`../coverage.md`](../coverage.md) (this area has no CONV-* rows). Copy comes from the boards in [`../canvas/aura/`](../canvas/aura/) (`NewChat`, `Chat`, `W2Chat*`) and the flows table in `W2ChatFlows.dc.html`.

**Setup:** open http://aura.localhost:4200 signed in as the owner, on the local stack with demo data (assistants "Lantern Row planner", "Trip scout", "Reading companion"; several demo chats). The Observatory is at http://observatory.localhost:4300. Board names like "Home helper" or "Energy contract comparison" are examples; use the matching demo item. Wording in quotes must match exactly. A step that needs a broken network uses the browser's DevTools › Network › Offline (ask a developer if unsure).

**How to read a line:** `[row] What to do → What you should see`. Tick the box when it matches; write what you saw when it doesn't.

## 1. New chat

- [ ] 1. [CHAT-01] Click "+ New chat" at the top of the sidebar → URL is /conversation; big "What can I help with?" heading with "Ask a question, drop in a file, or start a research." under it.
- [ ] 2. [CHAT-01] Look under the message box → four starter cards: "Compare two documents", "Plan my week", "Research a question", "Write something", each with a one-line hint.
- [ ] 3. [CHAT-01] Click "Plan my week" → its text fills the message box; nothing is sent yet.
- [ ] 4. [CHAT-01] Clear the box and look at Send → Send is disabled while the box is empty; placeholder reads "Message Aura".
- [ ] 5. [CHAT-01] Type a long draft with several line breaks (Shift+Enter) → the composer grows, then scrolls inside itself; the page does not jump.
- [ ] 6. [CHAT-01] Type "Which train gets me to Lantern Row by 9?" and press Enter → URL changes to /conversation/<id>; the chat title comes from the question; the chat appears first in the sidebar's recent chats.
- [ ] 7. [CHAT-01] Open a new chat right after the page loads (refresh first) → while setup loads, Send waits and "Getting your assistants ready…" shows.
- [ ] 8. [CHAT-02] On a new chat, click the assistant chip in the composer → a menu opens just below the chip over a dimmed page; the chip stays visible.
- [ ] 9. [CHAT-02] Read the menu → first option "Aura · The default assistant", then "Lantern Row planner", "Trip scout", "Reading companion"; the current one is highlighted; "Manage assistants" and "New assistant" sit at the bottom.
- [ ] 10. [CHAT-02] Pick "Trip scout" → the chip now reads "Trip scout"; no confirm dialog appears in a new chat.
- [ ] 11. [CHAT-02] Open the menu, click "Manage assistants" → goes to /agents (Assistants › All assistants).
- [ ] 12. [CHAT-02] Go back, open the menu, click "New assistant" → goes to /agents/new.
- [ ] 13. [CHAT-02] Turn one assistant off in Assistants, return, open the picker → that assistant is greyed with its reason and can't be picked.
- [ ] 14. [CHAT-02] With DevTools Offline on, open the picker → "Assistants couldn't load. You can still chat with Aura." with "Try again"; turn Offline off, click Try again → the list reloads in place.
- [ ] 15. [CHAT-01] Click "Research" in the composer → research mode shows on the chip; sending starts a research shown as a card in the thread.

## 2. Composer and files

- [ ] 16. [CHAT-16] In any chat, check the composer row → "Add files", "Research", the assistant chip (labelled "Chat options: <assistant>" for screen readers) and "Send"; under it "Aura can make mistakes. Check important numbers."
- [ ] 17. [CHAT-17] Click "Add files" → dialog "Add files" with "Aura reads them to answer this message." and tabs "Upload", "Files", "Images".
- [ ] 18. [CHAT-17] On Upload, read the drop zone → "Drop files here, or Choose files" and "Documents: PDF or Word (.docx), up to 100 MB. Images: PNG, JPEG or WebP, up to 25 MB."
- [ ] 19. [CHAT-17] Choose a PDF → an upload row with "Uploading… n%", then "Reading… you can send once it's ready", then "Ready"; the footer counts e.g. "1 ready · 2 on the way".
- [ ] 20. [CHAT-17] Choose a .tiff or .txt file → that row says "This file type can't be added. Use PDF, Word, PNG, JPEG or WebP." with "Remove".
- [ ] 21. [CHAT-17] Try to add a 9th file to one message → notice "You can add up to 8 files to one message (4 images)."
- [ ] 22. [CHAT-17] Open the "Files" tab → ready demo documents from Library › Files are listed with a search field; tick two → the button reads "Add 2 files".
- [ ] 23. [CHAT-16] Click "Add 2 files" → the dialog closes and two file chips sit in the composer; long names truncate; each chip has a remove (x) button.
- [ ] 24. [CHAT-16] Remove one chip → it disappears; the other stays.
- [ ] 25. [CHAT-16] Start an upload, switch DevTools to Offline mid-upload → the row shows "Upload stopped. Check your connection." with "Try again" and "Remove"; Send waits.
- [ ] 26. [CHAT-17] Click "Cancel" in Add files → dialog closes; nothing new is added.
- [ ] 27. [CHAT-17] If no files are ready in Library, open the Files tab → "No ready files yet".
- [ ] 28. [CHAT-19] Open the "Images" tab, click "Preview" on a saved image → an image preview dialog shows the full image scaled to fit, with "Open full size" and Close.
- [ ] 29. [CHAT-19] Click "Open full size" → the original image opens in a new tab; press Escape in the preview → back to the chat.
- [ ] 30. [CHAT-18] On the Images tab, click "Delete" on a saved test image → inline confirm with "Cancel" and "Delete"; Cancel closes it and the image stays.
- [ ] 31. [CHAT-18] Delete it for real → "Deleting…", then the tile is removed and a status line says "<name> was deleted."
- [ ] 32. [CHAT-16] Attach an image while an assistant whose model can't see images is selected → hint "<assistant> can't look at images. Choose a model that can in Chat options › Advanced, or remove the image." (no model name in the text; only in a tooltip).

## 3. Chat thread and replies

- [ ] 33. [CHAT-05] Open a demo chat from the sidebar → header shows the chat title, a "Chat details" icon and a "…" button labelled "Chat menu"; messages below, composer at the bottom.
- [ ] 34. [CHAT-05] Refresh the page → skeleton message bubbles show while it loads (no blank page, no spinner-only screen).
- [ ] 35. [CHAT-05] Under your own message → a small "Edit" button with a pencil icon.
- [ ] 36. [CHAT-05] Under an Aura reply → "Copy", "Try again", "Save to Library" (with a NEW tag).
- [ ] 37. [CHAT-05] Click "Copy" → toast "Answer copied."; paste somewhere to confirm the text was copied.
- [ ] 38. [CHAT-05] Click "Save to Library" → toast "Saved to Made by Aura." with "Open"; click Open → lands on /artifacts/<id> showing the saved answer.
- [ ] 39. [CHAT-05] Go to Library › Made by Aura → the saved answer is in the list.
- [ ] 40. [CHAT-14] Click "Try again" on the last reply → a new answer appears and a switcher "‹ Answer 2 of 2 ›" shows.
- [ ] 41. [CHAT-14] Click the previous arrow → the answer swaps in place and reads "Answer 1 of 2"; the next arrow brings back 2 of 2.
- [ ] 42. [CHAT-06] Send a new message → "Aura is thinking…" with dots, then text streams in; Send turns into "Stop"; the sidebar shows an answering dot on this chat.
- [ ] 43. [CHAT-06] Send a long question and click "Stop" while it streams → the reply ends with "Stopped early" and offers "Continue" and "Start over".
- [ ] 44. [CHAT-06] Click "Continue" → Aura carries on the same answer; on another stopped reply click "Start over" → a fresh answer replaces it.
- [ ] 45. [CHAT-06] While a long reply streams, scroll up → autoscroll stops and "Jump to latest" appears; click it → scrolls to the newest text.
- [ ] 46. [CHAT-07] Switch DevTools to Offline, send a message, then go back online → "Aura couldn't answer." (or "The connection dropped mid-answer.") with "Try again"; your message is back in the box.
- [ ] 47. [CHAT-07] Click "Try again" → the notice is replaced by the answer; on an interrupted notice, "Dismiss" clears it and partial text stays.
- [ ] 48. [CHAT-07] Click "Details" on a failure notice → opens "Details (advanced)" (CHAT-21).
- [ ] 49. [CHAT-08] On a reply with a steps line (e.g. "Read 3 files and checked 4 price pages"), click "Show steps" → steps expand inline with "Model thinking"; the button now reads "Hide steps".
- [ ] 50. [CHAT-08] On a reply with many steps → "Show 9 more steps" (or similar count) expands the rest.
- [ ] 51. [CHAT-08] Ask Aura to do something that needs your OK (e.g. create a reminder) → "Waiting for your OK on …" with "Allow once" / "Don't allow" and "Open in Inbox".
- [ ] 52. [CHAT-08] Click "Allow once" → the answer continues; the same item is gone from Inbox › Needs you.
- [ ] 53. [CHAT-09] On a reply that used files → numbered source chips; click a file chip → /documents/<id> in Library › Files.
- [ ] 54. [CHAT-09] Click a web source → the page opens in a new tab; raw ids never show in the labels.
- [ ] 55. [CHAT-09] On a reply with more than 5 sources → "Show n more sources" expands inline.
- [ ] 56. [CHAT-10] Send a message with Research on → a research card shows waiting/running with step and progress; "Open research" goes to /research/<id>.
- [ ] 57. [CHAT-10] When it finishes → card shows the result and "Open report" → /artifacts/<id>.
- [ ] 58. [CHAT-11] Ask "Remind me to pack for Trip scout's weekend on Friday at 09:00" → card "Create this reminder?" with title and time, and "Create reminder", "Change time", "No thanks".
- [ ] 59. [CHAT-11] Click "Change time" → date and time fields open inside the card (no new page).
- [ ] 60. [CHAT-11] Click "Create reminder" → "Creating…", then the card says "Created" and a toast "Reminder set…" with "Open" → /reminders/<id>.
- [ ] 61. [CHAT-11] On another card click "No thanks" → card shows "Declined".
- [ ] 62. [CHAT-12] On a reply showing "Used 1 memory: …", click "Why?" → popover "What Aura remembered" / "For this answer" over a dimmed page; Why? reports expanded.
- [ ] 63. [CHAT-12] In the popover → items marked Used / To review / Saved; "Open" goes to /memory/<id>; "Review suggestion" goes to /memory/candidates.
- [ ] 64. [CHAT-12] Click "Correct" on an item → /memory/<id>?action=correct; "Turn off" → /memory/<id>?action=disable.
- [ ] 65. [CHAT-13] Click "Edit" under your message → an editor opens on that message with "Save and get new answer" and "Cancel"; Save is off until you change the text.
- [ ] 66. [CHAT-13] Click "Cancel" → editor closes; message unchanged.
- [ ] 67. [CHAT-13] Edit the text and click "Save and get new answer" → "Saving…", then a new answer with "Answer 2 of 2"; an "Edited" label sits next to Edit. No "branch" wording anywhere.
- [ ] 68. [CHAT-15] Start an edit, refresh the page without saving → a notice offers "Restore edit", "Replace current draft" and "Discard".
- [ ] 69. [CHAT-15] Click "Restore edit" → the edit reopens on its message; toast "Edit restored".
- [ ] 70. [CHAT-15] Repeat, click "Replace current draft" → inline confirm with "Replace draft" / "Keep my draft"; "Discard" → inline confirm "Discard this edit?".

## 4. Chat options (assistant, personality, model)

- [ ] 71. [CHAT-03] In a chat with answers, click the assistant chip → popover "Chat options" / "Changes apply to your next message." opens just above the chip, left-aligned, over a dimmed page.
- [ ] 72. [CHAT-03] Read it → sections Assistant, Personality ("How the assistant talks." + "Use the assistant's default"), and a closed "Advanced"; buttons "Close" and "Apply changes" (off until you change something).
- [ ] 73. [CHAT-03] Open "Advanced" → the Model list with "Only change this if answers need a bigger or faster model."; model ids appear only here.
- [ ] 74. [CHAT-03] Change Personality, then click "Use the assistant's default" → Personality resets in the popover.
- [ ] 75. [CHAT-03] Click "Close" (or press Escape) → popover closes; nothing changes.
- [ ] 76. [CHAT-04] Pick "Reading companion" and click "Apply changes" → confirm "Switch this chat to Reading companion?" with "… will read the whole chat so far to keep going. Earlier answers stay as they were written." and a before → after line; the chip still shows the old assistant.
- [ ] 77. [CHAT-04] Click "Cancel" → dialog closes; old setup kept.
- [ ] 78. [CHAT-04] Apply again and click "Switch assistant" → "Switching…", then a marker "Switched to Reading companion · <personality>" in the thread; the chip now reads "Reading companion".
- [ ] 79. [CHAT-24] Turn off the assistant this chat uses (in Assistants), reopen the chat → "<assistant> is turned off." / "Pick another assistant to keep chatting." with "Pick another assistant".
- [ ] 80. [CHAT-24] Click "Pick another assistant" → Chat options opens; "Turn it on in Assistants" goes to /agents/<id>. Turn the assistant back on afterwards.

## 5. Chat details drawer and Details (advanced)

- [ ] 81. [CHAT-20] Click the "Chat details" icon in the header → a drawer opens on the right titled "Chat details" with a close button ("Close details").
- [ ] 82. [CHAT-20] Read the drawer → Assistant, Personality, Started, "Files in this chat", "What Aura remembered", "Manage memory", and a closed "Advanced".
- [ ] 83. [CHAT-20] Click the assistant name → /agents/<id>; back, click a file → /documents/<id>; back, click "Manage memory" → /memory.
- [ ] 84. [CHAT-20] Open a chat with many files → list is capped with "Show all n files".
- [ ] 85. [CHAT-20] Open "Advanced" → Model "(from the assistant)", last answer time, answer versions, "See how this answer was made", "Open in Observatory".
- [ ] 86. [CHAT-20] Click "Open in Observatory" → http://observatory.localhost:4300 opens on that run (Problems › run).
- [ ] 87. [CHAT-20] Click the close button → the drawer hides; focus returns to the details icon.
- [ ] 88. [CHAT-21] Click "See how this answer was made" → dialog "Details (advanced)" with answer cards (answering / finished / failed); ids and trace sit under "Technical details" on each card.
- [ ] 89. [CHAT-21] On a failed card → "Can retry: Yes" with "Retry"; on an answering card → "Stop this answer" shows "Stopping", then "Stopped".
- [ ] 90. [CHAT-21] Click "Close" → back to the chat.

## 6. Chat menu: rename, pin, archive

- [ ] 91. [CHAT-22] Click "…" (Chat menu) in the header → menu over a dimmed page: "Rename", "Pin to top" (NEW tag), "Archive", "Details (advanced)" with "Answers, models and tool activity".
- [ ] 92. [CHAT-22] Click "Rename" → the title becomes a "Chat name" field with "Save", "Cancel" and "Enter saves · Esc cancels".
- [ ] 93. [CHAT-22] Type "Lantern Row weekend plan" and press Enter → toast "Renamed to “Lantern Row weekend plan”."; the sidebar and header update.
- [ ] 94. [CHAT-22] Rename again and press Escape → the old title stays.
- [ ] 95. [CHAT-22] Click "Pin to top" → toast "Pinned to the top of your chats." with "Undo"; the chat moves to the top of the sidebar with a pin icon.
- [ ] 96. [CHAT-22] Click "Undo" in the toast → the chat is unpinned and back in its place.
- [ ] 97. [CHAT-22] Pin it again, refresh the page → it is still pinned (sidebar first, "Pinned" group in All chats).
- [ ] 98. [CHAT-22] Click "Details (advanced)" in the menu → the CHAT-21 dialog opens.
- [ ] 99. [CHAT-22] Click "Archive" → toast "Chat archived." with "Undo"; the chat leaves the sidebar's recent chats; Chats stays highlighted in the nav.
- [ ] 100. [CHAT-23] On the archived chat → banner "This chat is archived." / "It's read-only until you restore it." with "Restore chat"; the composer is off.
- [ ] 101. [CHAT-23] On the archived chat → "Copy" and "Save to Library" still work; "Try again" is off with tooltip "Restore the chat to get a new answer"; "Edit" is off with a tooltip.
- [ ] 102. [CHAT-23] Open the Chat menu on the archived chat → "Restore" replaces Archive; Rename is hidden.
- [ ] 103. [CHAT-23] Click "Restore chat" → "Restoring…", then toast "Chat restored."; composer turns on; chat is back in recent chats.
- [ ] 104. [CHAT-14] On an archived chat with two answers → the "Answer 1 of 2" arrows still work.

## 7. All chats list, search, row menu, sidebar

- [ ] 105. [CHAT-31] Look at the sidebar under Chats → up to 5 recent chats, pinned first with a pin icon, then "All chats"; long titles truncate and show the full title on hover.
- [ ] 106. [CHAT-31] Click a recent chat → /conversation/<id>; click "All chats" → the All chats page.
- [ ] 107. [CHAT-28] On All chats → URL is /conversation?view=all; heading "Chats", "Every chat you've had with Aura.", a "New chat" button.
- [ ] 108. [CHAT-28] Read the list → groups "Pinned", "Today", "Last 7 days", "Older"; each row shows title and "<assistant> · <time>"; a running chat shows "Answering".
- [ ] 109. [CHAT-28] Scroll to the bottom → "Showing n of N chats" and "Load 50 more" (when there are more than 50); click it → the next rows append.
- [ ] 110. [CHAT-28] Click a row → opens that chat; click "New chat" → /conversation new chat page.
- [ ] 111. [CHAT-28] Refresh All chats → row skeletons while loading; title and buttons stay.
- [ ] 112. [CHAT-29] Type "trip" in "Search chats" → the list filters titles as you type.
- [ ] 113. [CHAT-29] Type nonsense like "zzqx" → "No chats match these filters" / "Try another word, or show archived chats too." with "Clear filters".
- [ ] 114. [CHAT-29] Click "Clear filters" → search and filters reset; full list returns.
- [ ] 115. [CHAT-29] Click "Assistant: All" → a popover anchored to the chip lists assistants (with its own search when long); pick "Trip scout" → only its chats show and an active filter chip appears.
- [ ] 116. [CHAT-29] Click "Date: Any time" → options include Custom dates; Custom shows From/To and "Apply dates".
- [ ] 117. [CHAT-29] Turn on "Show archived" → archived chats appear with an "Archived" label.
- [ ] 118. [CHAT-29] Click "More filters" → a side panel with Model and Latest answer; failed rows read "last answer failed" / "last answer interrupted" (no raw status words).
- [ ] 119. [CHAT-30] Click "…" on a row (labelled "Actions for <title>") → menu over a dimmed page with "Rename", "Pin to top", "Archive", "Details (advanced)"; the row stays visible.
- [ ] 120. [CHAT-30] Click "Rename" → an inline field in the row; Enter saves with a toast, Escape cancels; the field allows up to 255 characters.
- [ ] 121. [CHAT-30] Click "Pin to top" → toast "Pinned." with "Undo"; the row moves into "Pinned". On a pinned row the menu shows "Unpin".
- [ ] 122. [CHAT-30] Click "Archive" on a row → toast "Chat archived." with "Undo"; Undo brings it back.
- [ ] 123. [CHAT-30] With Show archived on, open the menu of an archived row → only "Restore" and "Details (advanced)".
- [ ] 124. [CHAT-30] Click "Details (advanced)" on a row → opens that chat with the Details (advanced) dialog.
- [ ] 125. [CHAT-30] Open "…" on a sidebar recent chat → the same row menu works from the sidebar.

## 8. Access, errors and offline

- [ ] 126. [CHAT-26] Visit http://aura.localhost:4200/conversation/not-a-real-id → "We can't find this chat" / "It may have been deleted, or the link is wrong." with "Back to Chats" and "New chat".
- [ ] 127. [CHAT-26] Click "Back to Chats" → All chats; on the not-found page click "New chat" → new chat page.
- [ ] 128. [CHAT-25] Sign out in another tab, then send a message here → "Your session ended" / "Sign in again to see your chats. Nothing was changed." with "Sign in again"; sidebar shows no chat titles and no Inbox count.
- [ ] 129. [CHAT-25] Click "Sign in again" and sign in → back on the same chat with your draft restored.
- [ ] 130. [CHAT-27] Type a draft, switch DevTools to Offline → strip "You're offline." / "Your draft is still here and stays in this browser. We'll reconnect automatically."; Send is off with "You can send once you're back online."
- [ ] 131. [CHAT-27] Turn Offline off → "Reconnecting…", then "Back online." for about 3 seconds; draft still there; Send works.
- [ ] 132. [CHAT-25] With the API stopped (ask a developer), refresh a chat → "We couldn't load Aura" with "Try again" and "Details"; sidebar recents show as skeletons, no Inbox count; draft kept.

## 9. Phone (375px)

- [ ] 133. [CHAT-32] Set the window to 375px wide (DevTools device toolbar) and open a chat → full-screen chat with a Back button ("Back to Chats"), title, details icon and "…".
- [ ] 134. [CHAT-32] Tap Back → returns to the previous page (All chats or Today).
- [ ] 135. [CHAT-32] Tap the details icon → a bottom sheet with chat details, memory and Advanced including "See how this answer was made"; it scrolls inside itself.
- [ ] 136. [CHAT-32] Tap "…" → a menu sheet with Rename, Pin to top, Archive, "Details (advanced)" and "Cancel".
- [ ] 137. [CHAT-32] Tap the assistant chip → a Chat options sheet with Advanced and a "Close" / "Apply changes" footer.
- [ ] 138. [CHAT-32] Tap "Add files" → a full-screen picker; the Upload / Files / Images tabs fit or scroll sideways.
- [ ] 139. [CHAT-32] Open a new chat at 375px → welcome, starters and composer fit with no sideways scroll; "Edit" under your message is still reachable.
- [ ] 140. [CHAT-28] Open All chats at 375px → rows stack, titles truncate, filter chips scroll sideways, no page-wide sideways scroll.

## 10. Cross-cutting checks

### Phone width (375px)
- [ ] 141. [CHAT-32] On new chat, thread, All chats and every dialog/sheet, swipe sideways → the page never scrolls horizontally; code blocks scroll inside their own box.
- [ ] 142. [CHAT-31] At 375px tap the menu icon in the top bar → the sidebar opens as a drawer with recent chats; tapping a chat closes it and opens the chat.
- [ ] 143. [CHAT-17] At 375px in Add files, the tab strip scrolls sideways if it doesn't fit and every tab is reachable.
- [ ] 144. [CHAT-32] At 375px, buttons and chips you tap are at least finger-sized (about 44px tall); toasts and their Undo don't cover the composer.

### Light and dark
- [ ] 145. [CHAT-05] Switch theme to Dark (account menu › Theme) on a chat → text, user bubbles, steps, source chips and toasts are all readable; no white boxes or white bands.
- [ ] 146. [CHAT-28] In dark mode check All chats, filters popovers, row menu and rename field → no light-only colours; borders on inputs are visible.
- [ ] 147. [CHAT-03] In dark mode open Chat options, the switch confirm, Add files, image preview and Details (advanced) → dimmed backdrop is darker than the dialog; text readable.
- [ ] 148. [CHAT-23] In dark mode the archived banner, disabled buttons and "Answering"/"Pinned" pills are readable and distinct from enabled ones.
- [ ] 149. [CHAT-01] Set the theme to "Automatic" and switch the computer between light and dark → Aura follows without a reload glitch.

### Keyboard only (no mouse)
- [ ] 150. [CHAT-01] From the top of a new chat press Tab repeatedly → order: sidebar (New chat, nav, recent chats), then message box, starters, Add files, Research, assistant chip, Send; every stop has a visible blue focus ring.
- [ ] 151. [CHAT-16] In the message box press Enter → sends; Shift+Enter → new line.
- [ ] 152. [CHAT-02] Focus the assistant chip, press Enter → the menu opens; arrow keys move between assistants; Enter picks; Escape closes and focus returns to the chip.
- [ ] 153. [CHAT-03] Open Chat options by keyboard → focus moves into the popover; Tab stays inside; Escape closes with focus back on the chip.
- [ ] 154. [CHAT-04] In the switch confirm, Tab cycles Cancel and Switch assistant only; Escape closes like Cancel.
- [ ] 155. [CHAT-17] Open Add files by keyboard → focus inside the dialog; Left/Right arrow keys move between Upload, Files and Images tabs; Escape closes and returns focus to Add files.
- [ ] 156. [CHAT-22] Open the Chat menu with Enter → arrow keys move through items; Escape closes with focus back on "…".
- [ ] 157. [CHAT-22] Rename with the keyboard → Enter saves, Escape cancels, focus returns to the title.
- [ ] 158. [CHAT-20] Open the details drawer by keyboard → focus moves into it; Escape or the close button closes it and returns focus to the details icon.
- [ ] 159. [CHAT-05] Tab through a reply → Copy, Try again, Save to Library, version arrows, Show steps, Why? are all reachable and work with Enter/Space.
- [ ] 160. [CHAT-30] On All chats, Tab to a row's "…" and use the menu; Tab through search, filter chips, Show archived and Load 50 more.
- [ ] 161. [CHAT-19] In image preview and Details (advanced), Escape closes and focus goes back to what opened it.

### Reduced motion
- [ ] 162. [CHAT-06] Turn on "Reduce motion" (Windows: Settings › Accessibility › Visual effects › Animation effects off) and send a message → no sliding or bouncing; thinking indicator is static or a simple fade; text still appears.
- [ ] 163. [CHAT-20] With reduced motion, open the details drawer, menus, dialogs and toasts → they appear without slide animations; "Jump to latest" doesn't smooth-scroll.

### Screen reader labels (Windows Narrator: Ctrl+Win+Enter)
- [ ] 164. [CHAT-05] Icon-only buttons are announced: "Chat details", "Chat menu", "Back to Chats", "Copy answer", "Edit your message", "Previous answer", "Next answer", "Send message", "Add files".
- [ ] 165. [CHAT-03] The assistant chip is announced as "Chat options: <assistant>"; the version switcher as "Answer versions"; Show steps and Why? announce expanded/collapsed.
- [ ] 166. [CHAT-31] A pinned recent chat is announced with ", pinned"; the Inbox link as "Inbox, n need you".
- [ ] 167. [CHAT-30] Row menu buttons are announced as "Actions for <chat title>"; the search field as "Find chats" or "Search chats"; rename field as "Chat name".
- [ ] 168. [CHAT-28] While lists, chats and files load, the reader says "Loading chats" / "Loading chat" / "Loading your files" (not silence).
- [ ] 169. [CHAT-05] Toasts ("Answer copied.", "Saved to Made by Aura.", "Pinned.", "Chat archived.") are read out without moving focus.
- [ ] 170. [CHAT-17] Upload rows are announced with their status (e.g. "Uploading <file>", "Ready"), and error rows read their message.
