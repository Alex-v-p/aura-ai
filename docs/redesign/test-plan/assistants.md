# Assistants: Phase 2 browser test checklist

Area: Assistants, with three tabs: All assistants (`/agents`), Personalities (`/personas`) and Memory (`/memory`, with the chips Saved · To review `/memory/candidates` · Options `/memory/settings`). The assistant page has the tabs Basics · What it can use (`/agents/:id/tools`) · What it remembers (`/agents/:id/memory`) · History (`/agents/:id#versions`). Coverage rows ASST-01 to ASST-23, PERS-01 to PERS-14 and MEM-01 to MEM-31. Design sources: [`../coverage.md`](../coverage.md), [`../design-summary.md`](../design-summary.md), boards `canvas/aura/AssistantsList`, `Assistants`, `Personalities`, `W2Asst*` and `W2Mem*` (where each action leads: `W2AsstFlows.dc.html`, `W2MemFlows.dc.html`).

**Before you start**
- Open http://aura.localhost:4200/agents, signed in as the owner, on the local stack with demo data loaded.
- Demo assistants: **Aura** (always there), **Lantern Row planner**, **Trip scout**, **Reading companion**. Demo workflows: "Weekly order check", "Trip packing nudge". The canvas uses other examples ("Home helper", "Calm and practical", "Prefers trains…"). Check the **copy pattern, layout and destination**, not the example names.
- Only change things you created during the test (for example a new assistant "Test helper" or a memory "Test: boiler service every October"). Delete permanently only your own test memory.
- **Forcing states:** "Go offline" = DevTools › Network › Offline. "Slow load" = DevTools › Network › Slow 3G. A step marked *(setup)* needs a developer to stop a service, fake a response or use a non-owner account. Skip it if that isn't possible and write "not reproducible".
- **Copy rule:** where coverage.md and the boards differ, the board copy wins (design-summary §6a). Signed out reads "Your session ended" / **Sign in again**; not found reads "We can't find this …" / **Back to …**.
- Mark each check **Pass**, **Fail** (add a screenshot and what you saw), or **Skip** (say why).

## ASST-01 · Assistants header and tabs

1. [ASST-01] Click **Assistants** in the sidebar → /agents opens. Header "Assistants" / "Helpers with their own job, way of talking and memory.", tabs All assistants · Personalities · Memory, All assistants selected.
2. [ASST-01] Look at the header button on each tab → **New assistant** on All assistants, **New personality** on Personalities, **Add memory** on Memory.
3. [ASST-01] Click **Personalities** → URL /personas. Click **Memory** → URL /memory with the Saved chip selected.
4. [ASST-01] Reload /agents with Slow 3G → header, tabs and New assistant stay visible while the cards show skeletons ("Loading assistants…").
5. [ASST-01] On Memory, click **Add memory** → the Add memory dialog opens (MEM-08). On Personalities, **New personality** → /personas/new.
6. [ASST-01] *(setup)* Non-owner → no New assistant / New personality button; the note "Owners see "New assistant" here." shows instead.

## ASST-02 · All assistants list

7. [ASST-02] On /agents, each card shows a status pill (Turned on / Turned off), name, a one-line purpose, "Personality: …" and "Used in N workflows" or "Not used in workflows".
8. [ASST-02] Under the chips, the hint reads "Pick one in a new chat with the assistant picker." The last card is a dashed **New assistant** card: "Name it, say what it's for, pick a personality. One page."
9. [ASST-02] Click the **Trip scout** card → /agents/:id opens on Basics.
10. [ASST-02] Click the dashed New assistant card → /agents/new.
11. [ASST-02] Slow load → card-shaped skeletons; after about 8 s "Still loading…".
12. [ASST-02] Go offline and reload → "Assistants couldn't load" / "Nothing changed. Check your connection and try again." + **Try again**; New assistant is hidden. Go online, Try again → cards load.
13. [ASST-02] *(setup)* Only Aura exists → the Aura card plus the hint card "Make one for a job" + **New assistant**.
14. [ASST-02] Give a test assistant a very long name and purpose → the name truncates (full text on hover), the purpose clamps to 2 lines.
15. [ASST-02] *(setup)* More than 24 assistants → "Showing 24 of N" + **Load N more** appends cards in place.
16. [ASST-02] *(setup)* 403 → "You don't have access to assistants" + **Back to Today**, no Try again.

## ASST-03 · Filter chips

17. [ASST-03] Chips read **All N**, **Turned on N**, **Turned off N** with counts that add up.
18. [ASST-03] Click **Turned off** → only turned-off cards remain; the URL does not change page.
19. [ASST-03] With no turned-off assistants, click Turned off → "No turned-off assistants" / "Every assistant is turned on." + **Clear filter**, neutral tone.
20. [ASST-03] Click **Clear filter** → back to All, in place.

## ASST-04 · New assistant form

21. [ASST-04] Open /agents/new → back link "All assistants", title "New assistant", "Make a helper for one job. You can change everything later." One page, no wizard steps.
22. [ASST-04] Fields: Name; What it's for ("One sentence. Shown on its card and in the assistant picker."); Personality ("How it talks. It doesn't change what it can do." + Manage personalities); Instructions ("Tell it how to do its job, in your own words. The box grows as you type.").
23. [ASST-04] Click **Create assistant** with everything empty → "Give your assistant a name." and "Say in one sentence what it's for." under the fields; focus moves to Name.
24. [ASST-04] Type a name "Test helper", a purpose and instructions → "Draft saved on this device" shows near the buttons.
25. [ASST-04] Reload the page → banner "We kept your draft from earlier" / "Test helper, last changed today at HH:MM." + **Start over**; fields are filled. Start over → form clears.
26. [ASST-04] Paste a very long instruction → the box grows to about 12 lines, then scrolls, with a character count.
27. [ASST-04] Fill all fields, click **Create assistant** → /agents/:id of Test helper with banner "Test helper is ready" / "Pick it in any new chat." + **Start a chat with it**.
28. [ASST-04] Click **Start a chat with it** → a new chat opens with Test helper picked in the assistant picker.
29. [ASST-04] Go offline, then Create assistant → "We couldn't create Test helper" / "Everything you typed is kept." + **Try again**; nothing is lost.
30. [ASST-04] Slow load → "Loading personalities…" in the Personality field while you can already type in Name.
31. [ASST-04] *(setup)* No personalities → Personality shows "Aura's default voice" / "Balanced and clear" and "Aura's default voice will be used." + **Create a personality**.
32. [ASST-04] On an empty form, click **Cancel** → /agents with no dialog.

## ASST-05 · New assistant › Advanced: What it can use

33. [ASST-05] Open "Advanced: what it can use and remember" → "What it can use" / "Off unless you turn it on. It can only read, never change or send." with switches Search your memory and Search your files, both off.
34. [ASST-05] Below the switches → "Each one runs at most once per answer and stops after 30 seconds. What it searches for never shows up in activity history."
35. [ASST-05] Turn on Search your files → the switch flips and the draft note stays "Draft saved on this device".
36. [ASST-05] *(setup)* List fails → "We couldn't load what it can use" / "You can still create it with nothing turned on, and change this later." + **Try again** (reloads only that list).
37. [ASST-05] *(setup)* Nothing registered → "Nothing available to turn on yet". *(setup)* Non-owner → "Only the owner can change what assistants can use." and greyed switches.

## ASST-06 · New assistant › Advanced: What it remembers

38. [ASST-06] "What it remembers": Remember things **Off** ("Only uses what's in the chat.") / **Automatic** ("Brings up saved memories when they clearly help.").
39. [ASST-06] Three switches: Read your shared memories, Read its own memories ("Only what <name> saved."), Share what it learns.
40. [ASST-06] Pick Off → summary "<name> won't bring up saved memories. New ones can still be suggested for you to review."
41. [ASST-06] Note at the bottom: 'Match strictness, how many memories and which other assistants it can read from are on its "What it remembers" tab after you create it.'
42. [ASST-06] *(setup)* Settings rejected → "These memory settings weren't accepted. Go back to the defaults or try again." + **Use defaults**.

## ASST-07 · Personality picker

43. [ASST-07] Click the Personality field → a menu lists each personality with a one-line "how it talks" preview; turned-off ones are missing ("Turned-off personalities aren't listed.").
44. [ASST-07] Pick another option → menu closes, field shows it, focus returns to the field.
45. [ASST-07] Open the menu, press Esc → it closes with nothing changed. Click outside → same.
46. [ASST-07] In the menu, click **New personality** ("Comes back here with it picked") → /personas/new with banner "You came from New assistant".
47. [ASST-07] Save that personality → you return to /agents/new with your draft intact and the new personality picked.
48. [ASST-07] Click **Manage personalities** → /personas.
49. [ASST-07] *(setup)* List fails → "Personalities couldn't load" + retry inside the menu.

## ASST-08 · Discard new assistant?

50. [ASST-08] Fill /agents/new, click **Cancel** → dialog "Discard this new assistant?" / 'You've filled in a name, what it's for and instructions for "<name>". If you leave now, they're gone.'
51. [ASST-08] Buttons read **Keep editing** then **Discard** (secondary first). Keep editing → back on the form, fields intact.
52. [ASST-08] Cancel again, **Discard** → /agents and toast "Discarded the new assistant."
53. [ASST-08] Fill the form, then click a sidebar link (for example Today) → the same dialog appears before you leave.

## ASST-09 · Assistant page › Basics

54. [ASST-09] Open **Lantern Row planner** → back link "All assistants", name, "Used in N workflows · last changed <date>", status pill and an On switch; tabs Basics · What it can use · What it remembers · History.
55. [ASST-09] Basics has Name, What it's for, Personality (picker), Instructions, and "Saving keeps the old version under History." next to **Cancel** and **Save**.
56. [ASST-09] Side cards: "What it can use" and "What it remembers" summaries with **Open tab** links, and "Used in" (ASST-13).
57. [ASST-09] Change the purpose, click **Cancel** → field reverts in place.
58. [ASST-09] Change the purpose, click **Save** → toast "Saved. The old version is in History." with **View History**; it opens the History tab showing a new current version.
59. [ASST-09] Slow load → header and tab skeletons, then the page.
60. [ASST-09] Go offline, change a field, Save → "Couldn't save. Your changes are kept." inline; your text stays.
61. [ASST-09] *(setup)* Edited in another tab first → conflict message with **Load latest, keep my edits**; your text stays in the boxes.
62. [ASST-09] *(setup)* Non-owner → read-only fields, no Save, plus **Start a chat with it**.

## ASST-10 · Assistant not found / couldn't load

63. [ASST-10] Open http://aura.localhost:4200/agents/does-not-exist → "We can't find this assistant" / "It may have been deleted, or the link is wrong." + **Back to Assistants** (→ /agents).
64. [ASST-10] Open an assistant, go offline, reload → "Assistant details are unavailable" / "We couldn't reach Aura just now. Nothing was changed." + **Try again** + **Back to Assistants**.

## ASST-11 · Turn assistant off / on

65. [ASST-11] On Test helper, flip the On switch → an inline panel under the header "Turn off Test helper?" / "New chats can't pick it, and workflows that use it won't run until you turn it back on or choose another assistant. Its chats, history and settings stay."
66. [ASST-11] The panel lists the workflows that use it with their schedule (or nothing if none). Buttons **Cancel** and **Turn off**.
67. [ASST-11] Click **Cancel** (or press Esc) → panel closes, switch stays on, focus back on the switch.
68. [ASST-11] Flip again, **Turn off** → buttons show "Saving…" briefly, then pill "Turned off" and toast "Turned off Test helper." + **Undo**.
69. [ASST-11] Click **Undo** → it turns back on; toast "Turned on again".
70. [ASST-11] Go offline, try Turn off → "Couldn't turn it off. Try again." and the panel stays open.
71. [ASST-11] *(setup)* Used in more than 5 workflows → 5 names plus "and N more".

## ASST-12 · Turned-off assistant page

72. [ASST-12] With Test helper turned off → banner "Test helper is turned off" / "Chats and workflows can't use it. Everything it had is kept." + **Turn on**; header reads "turned off just now".
73. [ASST-12] Click **Turn on** → confirm panel "Turn on Test helper?"; confirm → pill Turned on, toast.
74. [ASST-12] On /agents the turned-off card shows the Turned off pill and is counted under the Turned off chip.

## ASST-13 · Used in

75. [ASST-13] On the assistant used by "Weekly order check" → the "Used in" card lists that workflow name; click it → /workflows/:id of that workflow.
76. [ASST-13] On Test helper → "Not used in workflows".
77. [ASST-13] *(setup)* More than 5 workflows → 5 rows + **See all N**, which expands the list in place. *(setup)* Load fails → "Couldn't load where it's used".

## ASST-14 · What it can use tab

78. [ASST-14] Click **What it can use** → URL /agents/:id/tools. Heading + "<name> can only read. It can't change, send or delete anything."
79. [ASST-14] Switches Search your memory and Search your files with plain descriptions; info banner "Private by design" / "What it searches for and what it finds never appear in activity history."
80. [ASST-14] Open **Advanced** → limits in words: Uses per answer "Once each", Time limit "30 seconds per search", Retries "None", Asks you first "Never needed: it only reads", Set by "Aura (can't be raised here)".
81. [ASST-14] Flip a switch, **Cancel** → it reverts. Flip, **Save** → toast "Saved. <name> can search your memory and files." (wording follows what is on) and a new row in Earlier versions.
82. [ASST-14] Go offline, Save → "Couldn't save. Refresh and try again." + Refresh; your choices are kept.
83. [ASST-14] *(setup)* Nothing registered → "Nothing available to turn on yet". *(setup)* Non-owner → "Only the owner can change what assistants can use." with read-only switches.

## ASST-15 · What it can use › Earlier versions

84. [ASST-15] Side card "Earlier versions": rows "Version N" + date + what was on, the newest with a **Current** badge; footer "Showing all N versions."
85. [ASST-15] Click an older row → it expands to show each switch On/Off and the limits.
86. [ASST-15] On Test helper (never changed) → "No earlier versions".

## ASST-16 · What it remembers tab

87. [ASST-16] Click **What it remembers** → URL /agents/:id/memory. "Saved memories <name> can bring into its answers."
88. [ASST-16] Remember things Off / Automatic, then the switches Read your shared memories, Read its own memories, Share what it learns.
89. [ASST-16] Pick **Off** → the note "Only uses what's in the chat. New memories still get suggested for you to review." with a **To review** link → /memory/candidates.
90. [ASST-16] Change a switch, **Save** → toast "Saved. New chats with <name> use this."; the old setup moves under Earlier versions.
91. [ASST-16] Slow load → Save disabled with "Loading current settings…".
92. [ASST-16] Go offline, Save → error banner; your choices stay.
93. [ASST-16] *(setup)* Non-owner → read-only controls, no Save.

## ASST-17 · What it remembers › More memory options

94. [ASST-17] Open **More memory options** → "How closely a memory must match" Loose / Balanced (recommended) / Strict; "Match needed for other assistants' memories"; "Most memories per answer" ("Between 1 and 8."); "Room for memories in each answer" Small (5%) … Largest (20%).
95. [ASST-17] Type 12 in Most memories per answer, Save → inline "Between 1 and 8."; nothing saved.
96. [ASST-17] "Also read memories saved by" shows chips (or "None") + **Add assistant**, with "It only reads their memories. It never talks to them or passes work on."
97. [ASST-17] Open **Exact values** → raw numbers (Recall threshold, Fallback threshold, Max memories, Context budget fraction) inline.

## ASST-18 · Fallback assistants picker

98. [ASST-18] Click **Add assistant** → popover with "Find an assistant" search and a checkbox list (Aura, Trip scout, Reading companion…); turned-off ones read "Turned off · its memories can still be read".
99. [ASST-18] Type "trip" → list filters in place. Tick Trip scout → "N picked" and a chip appears.
100. [ASST-18] Click **Done** (or Esc) → popover closes, focus back on Add assistant. Click a chip's × → it is removed.
101. [ASST-18] *(setup)* Only one assistant exists → "No other assistants".

## ASST-19 · What it remembers › Earlier versions

102. [ASST-19] Earlier versions card: "Version N · date · summary", the newest **Current**, older ones with **Use this version**; footer "Chats already going keep the version they started with."
103. [ASST-19] Click **Use this version** on an older row → toast "Now using version N." + **Undo**; the Current badge moves.
104. [ASST-19] Click **Undo** → the previous version is current again.
105. [ASST-19] *(setup)* Fails → inline error on that row. *(setup)* Non-owner → no Use this version.

## ASST-20 · History tab

106. [ASST-20] Click **History** → URL /agents/:id#versions. "Every save keeps a version. Old versions stay read-only."
107. [ASST-20] Each row: Version N, date and time, the purpose, "Changed: …" in words, a **Technical details** disclosure; the newest is Current, others have **Compare with current**.
108. [ASST-20] Open **Technical details** → prompt, memory, tools and model references inline.
109. [ASST-20] On Test helper (one save) → "Only one version so far". *(setup)* Many versions → **Load more** adds 20.

## ASST-21 · Compare two versions

110. [ASST-21] Click **Compare with current** on an older version → panel "Compare versions" with two selects (Compare … with …) and side-by-side Instructions.
111. [ASST-21] Added text is underlined green, removed text struck-through red, with the legend "Underlined green was added, struck-through red was removed." plus a line naming unchanged fields.
112. [ASST-21] Change a select → the columns update in place. Pick the same version twice → a message asks for two different versions.
113. [ASST-21] Click **Close** → back to the version list.

## ASST-22 · Assistant page on phone

114. [ASST-22] At 375px open an assistant → the tabs are a sideways-scrolling strip; the selected tab scrolls into view; no "Open section" dropdown.
115. [ASST-22] Scroll Basics → Save stays sticky at the bottom; no horizontal page scroll.

## ASST-23 · Signed out / no permission

116. [ASST-23] *(setup)* Expire the session, open /agents → signed-out sidebar (no New chat, no recents, "Not signed in"), "Your session ended" / "Sign in again to see your assistants. Nothing was changed." + **Sign in again** / "You'll come back to this page after signing in."
117. [ASST-23] Click **Sign in again**, sign in → you land back on the same /agents URL.
118. [ASST-23] *(setup)* 403 → "You don't have access to assistants" / "Your account doesn't have access to assistants or personalities. Ask the owner if you need it." + **Back to Today**.

## PERS-01 · Personalities list

119. [PERS-01] Open /personas → "How an assistant talks. Change one here and every assistant using it follows." A list on the left, the selected personality on the right.
120. [PERS-01] Each row: name and "Used by N assistants" or "Not used"; turned-off ones carry a **Turned off** badge.
121. [PERS-01] Click a row → it opens in the right pane; URL /personas/:id.
122. [PERS-01] Slow load → list and detail skeletons ("Loading personalities…").
123. [PERS-01] Go offline, reload → "Personalities couldn't load" / "Nothing changed. Your assistants keep talking the way they did." + **Try again**.
124. [PERS-01] *(setup)* None → "Give Aura a voice" / "A personality sets how an assistant talks: tone, length, what to avoid. Any assistant can use it." + **Create a personality** (→ /personas/new).
125. [PERS-01] Long name/description → name truncates, description clamps to 2 lines.

## PERS-02 · New personality form

126. [PERS-02] Click **New personality** → /personas/new, "How an assistant talks. Any assistant can use it." Fields Name, Description ("One line. Shown in the personality picker."), How it talks ("Write it like you'd brief a person. Tone, length, what to avoid.").
127. [PERS-02] **Save personality** with no name → inline "Add a name."
128. [PERS-02] Fill "Test voice" and How it talks → "Draft saved on this device"; Save personality → /personas/:id of it + toast "Saved".
129. [PERS-02] Go offline, Save → "Couldn't save. Everything you typed is kept."
130. [PERS-02] Cancel on an empty form → /personas, no dialog.

## PERS-03 · New personality › Try it

131. [PERS-03] Try it card: "Optional · Not saved", "Hear how it talks before you save. It doesn't use your chats, memory or files.", a Test message box and **Try**.
132. [PERS-03] Empty box → "Type a message to hear how it talks".
133. [PERS-03] Type a question, **Try** → "Writing a sample…", then a sample reply labelled **Not saved**.
134. [PERS-03] Advanced › "Model for this preview": Default (same as your assistants) / Fast, shorter replies / Most capable, with "Only changes this test."
135. [PERS-03] *(setup)* Preview fails → "Couldn't write a sample right now. Try again in a moment." (no model name in the message).

## PERS-04 · Discard new personality?

136. [PERS-04] Fill the form, **Cancel** → dialog "Discard this new personality?" / '"<name>" and what you wrote about how it talks will be lost. Nothing was saved yet.'
137. [PERS-04] **Keep editing** → back, fields kept. **Discard** → /personas + toast "Discarded the new personality."

## PERS-05 · Personality detail / edit

138. [PERS-05] Open a personality used by an assistant → Name, Description, How it talks, Try it, History, "Used by", and the note "Saving updates <assistant names>. Old versions stay in History." by Cancel / Save.
139. [PERS-05] Edit How it talks, **Cancel** → reverts. Edit, **Save** → toast "Saved. <assistants> now talk this way."; a new version in History.
140. [PERS-05] Go offline, Save → inline error, your text stays. *(setup)* Changed elsewhere → conflict message.
141. [PERS-05] Long How it talks → the box scrolls; long name truncates.

## PERS-06 · Personality not found / couldn't load

142. [PERS-06] Open /personas/does-not-exist → "We can't find this personality" / "It may have been deleted, or the link is wrong." + **Back to Personalities**.
143. [PERS-06] Go offline, reload a personality → "Couldn't load this personality" / "We couldn't reach Aura just now. Nothing was changed." + **Try again** + **Back to Personalities**.

## PERS-07 · Try it (on a saved personality)

144. [PERS-07] Type a test message, **Try** → "Writing a sample…" then a reply labelled **Not saved**; the personality does not change.
145. [PERS-07] Advanced › Model → note "Only changes this test. Assistants keep their own model."
146. [PERS-07] On a turned-off personality → Try is disabled with "Turn it on to try it."
147. [PERS-07] *(setup)* Models fail → **Try loading models again** inside Advanced.

## PERS-08 · Turn personality off / on

148. [PERS-08] On "Test voice", click **Turn off** → inline panel "Turn off Test voice?" / "New assistants can't pick it. Assistants already using it keep talking this way." with the affected list ("No assistants use it" if none).
149. [PERS-08] **Cancel** or Esc → panel closes, focus back on Turn off.
150. [PERS-08] **Turn off** → "Saving…", then toast "Turned off Test voice." + **Undo**. Undo → it is on again.
151. [PERS-08] Go offline, Turn off → inline error, panel stays open.

## PERS-09 · Turned-off personality

152. [PERS-09] With Test voice off → banner "Turned off" / "New assistants can't pick it; assistants already using it keep it." + **Turn on**.
153. [PERS-09] **Turn on** → confirm "Turn on Test voice?" / "New assistants can pick it again. Assistants that already use it are not changed."; confirm → toast "Turned on Test voice."
154. [PERS-09] While off, open the Personality picker on /agents/new → Test voice is not listed.

## PERS-10 · Used by

155. [PERS-10] "Used by" lists each assistant name with its status (Turned on / Turned off); click a name → /agents/:id.
156. [PERS-10] On Test voice → "No assistants use this yet".

## PERS-11 · Personality History

157. [PERS-11] History lists "Version N · saved <date>", the newest "Current", the first "created <date>". Click an old version → it opens to show how it talked then.
158. [PERS-11] On a new personality → "Only one version so far".

## PERS-12 · Compare personality versions

159. [PERS-12] Click **Compare versions** → panel "Compare versions" (NEW tag) with two selects and side-by-side "How it talks".
160. [PERS-12] Green underline = added, red strikethrough = removed, legend in words, plus "Name and description: no change." when true.
161. [PERS-12] Change a select → columns update. **Close** or Esc → back to the personality.

## PERS-13 · Personalities on phone

162. [PERS-13] At 375px, /personas → the list fills the screen. Tap a row → the detail fills the screen with a **Back** link.
163. [PERS-13] Tap Back → the list. No horizontal scroll on either screen.

## PERS-14 · Signed out / no permission (Personalities)

164. [PERS-14] *(setup)* Expire the session, open /personas → "Your session ended" + **Sign in again**; after signing in you return to /personas.
165. [PERS-14] *(setup)* 403 → "You don't have access to assistants", no Try again, **Back to Today**.

## MEM-01 · Memory › Saved list

166. [MEM-01] Open /memory → chips Saved · To review (with a count) · Options; "What Aura remembers about you. Assistants use it to help."; Search memory, **Status: Active**, **More filters**, "N memories", a "Group by topic" checkbox with a NEW tag.
167. [MEM-01] Each row: memory text (2 lines max), "All my assistants" or "Only <assistant>", where it came from ("From chat …", "Added by you", "From file …"), "Updated …", and a **Pinned** pill where pinned.
168. [MEM-01] Only active memories show by default; the count matches the Active number in the Status menu.
169. [MEM-01] Click "Only <assistant>" name in a row → /agents/:id/memory of that assistant.
170. [MEM-01] With more than 50 → "Showing 50 of N" + **Load 50 more** appends rows in place.
171. [MEM-01] Tick **Group by topic** → topic headers ("Home · N", "Travel · N") appear in the same list.
172. [MEM-01] Slow load → row skeletons; screen readers hear "Loading memories".
173. [MEM-01] Go offline, reload → "We couldn't load your memories" / "Nothing was changed or deleted. Check that Aura is running, then try again." + **Try again**; filters stay.
174. [MEM-01] *(setup)* No memories (memory on) → "Aura hasn't saved anything yet" / "When you tell Aura something worth keeping, it shows up here. You can also add one yourself." + **Add memory**.

## MEM-02 · Memory first use

175. [MEM-02] *(setup)* Memory not set up → banner "Let Aura remember what matters" / "Turn on memory and Aura picks up useful things from your chats…" + **Turn on memory** + **Add one yourself**.
176. [MEM-02] Click **Turn on memory** → /memory/settings first-time setup (MEM-25).
177. [MEM-02] Instead add one by hand → the banner shrinks to "Automatic memory is off. Aura only keeps what you add yourself." + Turn on memory; toast "Memory added."
178. [MEM-02] After Save and turn on → one-time notice "Memory is on" / "New things Aura learns from chats will show up here or in To review."

## MEM-03 · Search and Status

179. [MEM-03] Type a word from a demo memory in Search memory → the list filters as you type, focus stays in the box, the URL gets ?q=, and a line reads "N memory matches "…"".
180. [MEM-03] Click **Status: Active** → menu Active · Not used lately · Turned off · Archived · All, each with a count; All equals the sum.
181. [MEM-03] Pick **All** → rows carry their status pill (Turned off, Archived, Not used lately).
182. [MEM-03] Type "zzzz" → "No memories match these filters" / "Try another word, or clear the filters to see everything." + **Clear filters** → full list back.
183. [MEM-03] Go offline, search → "We couldn't load your memories" / "Your search is kept. Nothing was changed." + Try again; the search text stays.
184. [MEM-03] Paste more than 200 characters → the box stops at 200.

## MEM-04 · More filters

185. [MEM-04] Click **More filters** → panel under the toolbar: Assistant, Who can use it (Any / All my assistants / Only one assistant), Type, Where it came from, Saved between, At least this sure, "Also show replaced and contradicted memories".
186. [MEM-04] Set 2 filters → the list reloads each time; the button shows a badge "2"; "N filters on · the list updates as you change them".
187. [MEM-04] Tick "Also show replaced and contradicted memories" → Replaced / Contradicted rows appear.
188. [MEM-04] **Clear filters** → all off, badge gone. Press Esc → panel folds, focus back on More filters.

## MEM-05 · Memory details drawer

189. [MEM-05] Click a memory row → a drawer opens on the right (about 440px), URL /memory/:id. It shows the text, pills (type, Pinned), "Updated …", **Correct**, **Pin/Unpin**, **More actions**.
190. [MEM-05] Below: Who can use it, Saved, Last used; "Why Aura knows this" with the source quote and **Open chat at this message**; History timeline; Advanced.
191. [MEM-05] Click **Pin** → inline change + toast "Pinned." + **Undo**. Undo → toast "Undone".
192. [MEM-05] Click **Open chat at this message** → the chat opens scrolled to that message. For a file source → the file in Library.
193. [MEM-05] Press Esc (or ×) → drawer closes, URL back to /memory with your filters kept.
194. [MEM-05] Go offline, open a memory → "Memory details are unavailable" + **Try again**.
195. [MEM-05] On desktop with nothing open → "Select a memory" placeholder (if the layout shows the empty pane).

## MEM-06 · Details › Advanced

196. [MEM-06] Open **Advanced** in the drawer → plain labels: Type, How sure, Importance, Fades after, Current relevance, Valid, Linked memories, Versions, Search index, Memory ID, Source IDs.
197. [MEM-06] Click a linked memory → the drawer switches to that memory (/memory/:otherId). Click **Show all versions** → the list expands in place.
198. [MEM-06] A memory with no links → "No relations"; no search data → "No embedding metadata".

## MEM-07 · Memory details on phone

199. [MEM-07] At 375px tap a memory → a full page with "Back to Memory" at the top, no drawer.
200. [MEM-07] Tap **Back to Memory** → the list with your search and filters kept. Dialogs from here open as bottom sheets.

## MEM-08 · Add memory

201. [MEM-08] Click **Add memory** → dialog "Add memory", "What should Aura remember?" ("One fact or preference, in your own words."), Who can use it (All my assistants / Only one assistant), Advanced, **Cancel** / **Save**.
202. [MEM-08] Pick **Only one assistant** → an Assistant picker appears with the demo assistants.
203. [MEM-08] Open Advanced → Type, How sure are you (Certain / Fairly sure / Not sure), Importance, How long to keep (… "Until I delete it (pin)").
204. [MEM-08] Type "Test: boiler service every October", **Save** → spinner, then the new memory opens in the drawer (/memory/:newId) and toast "Memory saved."
205. [MEM-08] Open Add memory, type, press Esc → dialog closes, draft discarded.
206. [MEM-08] Go offline, Save → error, text kept; an "unsure if saved" warning says retrying is safe.

## MEM-09 · Correct memory

207. [MEM-09] On your test memory click **Correct** → inline form "Correct this memory" at the top of the drawer, text prefilled, "Why is this changing?" ("Kept in History so you can see what changed.").
208. [MEM-09] Save correction with no reason → asks for a reason.
209. [MEM-09] Edit text, give a reason, **Save correction** → drawer shows the new text, History gains "Corrected by you", toast "Correction saved."
210. [MEM-09] Go offline, save → "Your text stays here if saving fails." holds true. **Cancel** → back to the drawer view.

## MEM-10 · Row … menu

211. [MEM-10] Click a row's **…** → menu Pin · Correct… · Turn off · Archive · Link to another memory… · Delete permanently… (last, red).
212. [MEM-10] On a turned-off memory (Status: All) → the menu shows **Turn back on** instead of Turn off.
213. [MEM-10] Press Esc → menu closes, focus back on ….

## MEM-11 · Details More actions menu

214. [MEM-11] In the drawer click **More actions** → Turn off (or Turn back on), Archive, Link to another memory…, Delete permanently… (last, red). Each opens its dialog (MEM-12 to MEM-15).

## MEM-12 · Turn off / Turn back on

215. [MEM-12] Turn off your test memory → dialog "Turn off this memory?" / 'Assistants won't use "…" until you turn it back on. Nothing is deleted.' + "Used by: …"; **Cancel** / **Turn off**.
216. [MEM-12] **Turn off** → drawer shows a Turned off pill; toast "Turned off." + **Undo**.
217. [MEM-12] Turn it back on → "Turn this memory back on?" / 'Assistants can use "…" again from their next answer.'; confirm → pill gone, toast "Turned back on."
218. [MEM-12] Go offline, confirm → inline error, dialog stays.

## MEM-13 · Archive

219. [MEM-13] Archive your test memory → "Archive this memory?" / "Assistants stop using it and it leaves your list. You can find it under Status: Archived and bring it back any time."
220. [MEM-13] **Archive** → drawer closes, row gone, toast "Archived." + **Undo**.

## MEM-14 · Link to another memory

221. [MEM-14] More actions › Link to another memory… → dialog with **Replaces** ("The other one is out of date") / **Contradicts** ("They can't both be true") and "Which memory?" search with radio results (no ID field).
222. [MEM-14] Type a word → results update; "zzzz" → no matches message.
223. [MEM-14] Pick Replaces + a memory, **Link** → drawer; the link shows under Advanced; toast "Linked."

## MEM-15 · Delete permanently

224. [MEM-15] On your own test memory, Delete permanently… → "Delete this memory permanently?" / '"…" and its history will be deleted. Assistants can't use it again. This can't be undone.'
225. [MEM-15] Check the "Might you want it later? Archive it instead." link → it switches to the Archive dialog.
226. [MEM-15] The red **Delete permanently** button stays disabled until you type DELETE in "Type DELETE to confirm".
227. [MEM-15] Type DELETE, confirm → back to /memory without the row; toast "Deleted permanently." with no Undo.

## MEM-16 · Turned off / archived view

228. [MEM-16] Status › Turned off → "N turned off"; open one → banner "Turned off" / "Assistants won't use this until you turn it back on. Nothing was deleted." + **Turn back on**.
229. [MEM-16] Status › Archived → open one → "Archived on <date>" / "Assistants don't use it and it's hidden from your list. Bring it back any time." + **Bring back** + **Delete permanently**.
230. [MEM-16] **Bring back** → it is active again; toast "Brought back."

## MEM-17 · Memory not found

231. [MEM-17] Open /memory/does-not-exist → in the drawer area "We can't find this memory" / "It may have been deleted, or the link is wrong." + **Back to Memory** (→ /memory).
232. [MEM-17] Open the link of the memory you deleted in step 227 → the same message, nothing else revealed.

## MEM-18 · To review list

233. [MEM-18] Click the **To review** chip → /memory/candidates, "N suggestions from your chats. Keep the ones that are right.", **Select all**, rows with checkboxes.
234. [MEM-18] Each row: suggestion text, "From chat "…" · when", and a tag where it applies (Personal, Updates a memory, Incomplete). The chip count matches.
235. [MEM-18] Slow load → "Loading suggestions" skeletons.
236. [MEM-18] Go offline, reload → chip shows "–", "We couldn't load your suggestions" / "Nothing was kept or removed. Try again." + **Try again**.
237. [MEM-18] *(setup)* None → "Nothing to review" / "Suggestions from your chats wait here when Aura isn't sure or something is personal."
238. [MEM-18] *(setup)* More than 20 → "Showing 20 of N" + **Load more**.

## MEM-19 · Suggestion details

239. [MEM-19] Click a suggestion → drawer "Suggestion N of M", URL ?selected=:id, text, "Noticed …", **Keep** · **Edit and keep** · **Don't keep**.
240. [MEM-19] "Aura noticed this in your chat" shows the quote + **Open chat at this message** (→ the chat at that message).
241. [MEM-19] "If you keep it" explains what it replaces (link → that memory on Saved) and who can use it.
242. [MEM-19] **Keep** → the next suggestion opens; toast "Saved to memory." + **Undo**.
243. [MEM-19] Advanced → How sure, Sensitivity, Based on, Suggestion type, Valid until.
244. [MEM-19] Nothing selected → "Select a suggestion" / "See where it came from, then keep it or let it go." Offline → "Suggestion details are unavailable" + Try again.

## MEM-20 · Edit and keep

245. [MEM-20] Click **Edit and keep** → inline form: Memory text (prefilled), Who can use it visible, Advanced (What this does, Related memory with **Change…**, Type, Valid until "Leave empty for no end.").
246. [MEM-20] Change… opens the same search picker as Link to another memory.
247. [MEM-20] Edit, **Keep** → next suggestion; toast "Kept with your edits." + **Undo**. **Keep reviewing** → back to details, edits dropped.

## MEM-21 · Don't keep

248. [MEM-21] Click **Don't keep** → "Don't keep this?" / "Why not?" ("Helps Aura suggest better") chips Not worth keeping (preselected) · Not true · Too personal · Out of date, plus an optional Note.
249. [MEM-21] Click **Don't keep** without changing anything → next suggestion; toast "Not kept." **Cancel** → back to details.

## MEM-22 · Several at once (NEW)

250. [MEM-22] Tick 2 suggestions → a dark bar "2 selected" with **Keep selected** · **Don't keep selected** · **Clear selection**.
251. [MEM-22] **Keep selected** → progress in the bar, the list refreshes; toast "Kept 2 memories." + **Undo**.
252. [MEM-22] *(setup)* Some fail → "n of m kept"; failed ones stay selected with **Try again** that retries only them.
253. [MEM-22] **Clear selection** → the bar goes away.

## MEM-23 · Incomplete suggestion

254. [MEM-23] *(setup)* Open an incomplete suggestion → "This suggestion is incomplete"; Keep and Edit and keep are disabled; only **Don't keep** and **Skip**.
255. [MEM-23] **Skip** → next suggestion, this one stays in the list. Don't keep → toast "Not kept."

## MEM-24 · Memory Options

256. [MEM-24] Click the **Options** chip → /memory/settings: "Memory from chats" with the switch "Let Aura remember things from chats" (NEW) and its explanation.
257. [MEM-24] Flip the switch → saved at once; toast "Saved." Flip it back.
258. [MEM-24] "What assistants may use" / "Each assistant has its own setting under Assistants › What it remembers." + **Open assistants** → /agents.
259. [MEM-24] Slow load → "Checking your models…". *(setup)* Fail → "Memory settings need attention" + Retry.

## MEM-25 · First-time setup

260. [MEM-25] *(setup)* Not set up → "Turn on memory" card with three promises (Stays on this computer · You can see all of it · You decide on the personal stuff) and recommended models prefilled.
261. [MEM-25] **Choose different models** → two model pickers unfold.
262. [MEM-25] Save and turn on stays disabled until "I understand Aura will read my future finished chats to remember things." is ticked.
263. [MEM-25] Tick, **Save and turn on** → "Verifying models…", then Options; toast "Memory is on."
264. [MEM-25] *(setup)* No models → "Install a model first" + **Check again**; commands hidden behind "Show the install commands".

## MEM-26 · Memory search (rebuild)

265. [MEM-26] "Memory search" card shows "Search is up to date" (with the memory count) or "Updating memory search: N of M memories" with a bar.
266. [MEM-26] **See in Tasks** → /tasks/:id of the memory search task.
267. [MEM-26] *(setup)* Stopped → **Resume** continues the progress.

## MEM-27 · Options › Advanced: models

268. [MEM-27] Open "Advanced: models" → "Model for understanding chats" and "Model for memory search" pickers, "Current: … · verified <date>", **Save models**, and "Installed local models" with Ready / Not compatible.
269. [MEM-27] Pick a different memory search model → a warning that memory search will be rebuilt. Do not save on shared demo data unless allowed; if saved, toast "Saved. Memory search is updating." + See in Tasks.
270. [MEM-27] *(setup)* None compatible → "No compatible local models found".

## MEM-28 · Assistant › What it remembers (from Memory)

271. [MEM-28] On Saved, click an assistant name in a row → /agents/:id/memory, the same page as ASST-16 (one design). Back link "All assistants" → /agents.

## MEM-29 · What it remembers › Earlier versions

272. [MEM-29] Same section as ASST-19; **Use this version** gives "Now using version N" and the Current pill moves. History tab → ASST-20.

## MEM-30 · Memory signed out

273. [MEM-30] *(setup)* Expire the session, open /memory → signed-out sidebar with no recents, no Inbox or To review counts; "Your session ended" / "Sign in again to see your memory. Nothing was changed." + **Sign in again**.
274. [MEM-30] Sign in → back on the same memory page. *(setup)* Expire mid-action → inline "You were signed out, your change wasn't saved".

## MEM-31 · Chat "Used 1 memory · Why?"

275. [MEM-31] In a demo chat where an answer used a memory, click "Used N memory · Why?" → it lists the memories used; click one → /memory/:id drawer. **Manage memory** → /memory.

## Cross-cutting checks

**Phone width (375px)**: DevTools › device toolbar, 375 × 812.
276. [ASST-01] On /agents, /personas and /memory there is no horizontal page scroll; the Assistants tab strip scrolls sideways and the selected tab stays in view.
277. [ASST-22] The sidebar becomes a drawer behind the menu button; it opens, traps focus, and closes with Esc or a tap outside.
278. [ASST-22] The assistant page tab strip (Basics · What it can use · What it remembers · History) scrolls sideways; the Memory chips (Saved · To review · Options) fit or scroll without cutting text.
279. [ASST-04] /agents/new and /personas/new are a single column; buttons and inputs are at least 44px tall.
280. [MEM-07] Memory dialogs (Add, Turn off, Archive, Link, Delete) open as bottom sheets; the To review details open full page with a back link (MEM-19).
281. [MEM-22] The bulk selection bar fits at 375px without overlapping rows.

**Light and dark**: switch with the account menu › Theme (Automatic / Light / Dark).
282. [ASST-02] In Dark, cards, tabs, chips, drawers, menus and dialogs all switch: no white boxes, no hard-coded light backgrounds, no unreadable grey text.
283. [ASST-03] Status pills (Turned on success, Turned off neutral, Pinned, Personal, Updates a memory, NEW info tag) are readable on their backgrounds in both themes.
284. [ASST-21] Compare colours (green added, red removed) are readable in both themes and also carry underline / strikethrough (ASST-21, PERS-12).
285. [MEM-15] The dialog scrim darkens the page in both themes; the red Delete permanently text and button are readable.
286. [MEM-22] The dark selection bar keeps readable text and focus rings in Light and Dark.
287. [ASST-23] Signed-out and not-found cards (ASST-10, PERS-06, MEM-17, MEM-30) look right in Dark too.

**Keyboard only**: put the mouse away and start from the address bar.
288. [ASST-01] Tab through /agents → sidebar, New assistant, tabs, chips, cards in screen order; every stop has a visible 2px focus ring.
289. [ASST-01] Focus the Assistants tabs → Left/Right arrows move between All assistants, Personalities and Memory; only the active tab is a Tab stop. Same on the assistant page tabs [ASST-09].
290. [ASST-04] Create an assistant by keyboard: fill fields, open the Personality picker with Enter, pick with arrows + Enter, Tab to Create assistant, Enter → the new page opens.
291. [ASST-08] In the Discard dialog, Tab stays inside, Esc closes it with focus back on Cancel. Repeat for [PERS-04], [MEM-08], [MEM-12], [MEM-13], [MEM-14], [MEM-15].
292. [ASST-11] Toggle the On switch with Space; the confirm panel gets focus; Esc closes it and focus returns to the switch. Same for [PERS-08].
293. [ASST-18] In the fallback picker, type to search, Space ticks an assistant, Esc / Done closes with focus back on Add assistant.
294. [MEM-05] Enter on a memory row opens the drawer with focus inside; Esc closes it and focus returns to that row.
295. [MEM-10] Open the row … menu with Enter; arrows move through items; Esc closes with focus back on ….
296. [MEM-19] Review by keyboard: Enter on a suggestion, Tab to Keep, Enter → next suggestion gets focus; Space ticks row checkboxes [MEM-22].
297. [MEM-03] The Status menu opens with Enter, arrows pick an option, Esc closes it.

**Reduced motion**: Windows Settings › Accessibility › Visual effects › Animation effects off, or DevTools › Rendering › prefers-reduced-motion: reduce.
298. [ASST-02] Skeletons do not shimmer; drawers, menus, dialogs, panels and toasts appear without sliding.
299. [MEM-26] The memory search progress bar and the bulk progress [MEM-22] still show progress without a sweeping animation; "Writing a sample…" [PERS-03] does not animate.

**Screen reader**: Windows Narrator (Ctrl+Win+Enter) or NVDA.
300. [ASST-01] Tabs read as "tab, 1 of 3, selected"; the page heading reads "Assistants"; chips announce their counts.
301. [ASST-02] Loading announces "Loading assistants" once (and "Loading memories" [MEM-01], "Loading suggestions" [MEM-18]); the busy region is marked busy.
302. [ASST-09] Toasts ("Saved. The old version is in History.", "Turned off …", "Pinned.", "Saved to memory.", "Deleted permanently.") are announced without moving focus.
303. [ASST-11] The On switch reads its name and state ("Turned on, switch, on"); status pills read as words, not only colour.
304. [ASST-04] Field errors ("Give your assistant a name.", "Add a name.", "Between 1 and 8.") are read with their field.
305. [MEM-05] Icon-only buttons have names: drawer ×, row … ("More actions for …"), chip × in the fallback list [ASST-18].
306. [MEM-15] Dialogs read their title and body on open; the DELETE box has a label.
307. [ASST-21] The compare legend is read as text ("Underlined green was added, struck-through red was removed."), and added/removed text is announced (PERS-12 too).
308. [MEM-18] Each suggestion checkbox names its suggestion; "6 selected" updates are announced [MEM-22].
