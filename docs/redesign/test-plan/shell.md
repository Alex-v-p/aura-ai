# App shell and Settings: Phase 2 browser test checklist

Area: app shell (sidebar, collapsed rail, phone top bar and drawer, account menu, theme, sign-in and app-level states, toasts) and the Settings page. Coverage rows SHELL-01 to SHELL-13 and SET-01 to SET-04. Design sources: [`../coverage.md`](../coverage.md), [`../design-summary.md`](../design-summary.md), boards `canvas/aura/W2Conn*.dc.html` (mainly W2ConnFlows, W2ConnStatesShell, W2ConnStatesShell2, W2ConnStatesSettings, W2ConnAccount, W2ConnDrawer, W2ConnCollapsed, W2ConnSettings, W2ConnSettingsAdvanced, W2ConnSignIn, W2ConnExpired, W2ConnStartup, W2ConnNoAccess, W2ConnOffline, W2ConnToasts) and `TodayPhone.dc.html`.

**Before you start**
- Open http://aura.localhost:4200/today, signed in as the owner, on the local stack with demo data loaded.
- The demo data differs from the canvas examples. Check the **copy pattern, layout and destination**, not the canvas example names. Your recent chats are the demo chats. The owner's name and email are whatever the demo account uses.
- **Window sizes:** desktop = 1280px or wider. Tablet = 1024px. Phone = 375px (DevTools › device toolbar).
- **Forcing states:** "Go offline" = DevTools › Network › Offline (or turn off Wi-Fi). "Slow load" = DevTools › Network › Slow 3G. "End the session" = DevTools › Application › Cookies › delete the Aura session cookie while the page is open. A step marked *(setup)* needs a developer to stop a service, fake a response or sign in with a second, non-owner test account. Skip it if that isn't possible and write "not reproducible".
- Mark each check **Pass**, **Fail** (add a screenshot and what you saw), or **Skip** (say why).

## SHELL-01 · Sidebar, expanded (desktop)

1. [SHELL-01] At 1280px, look at the sidebar from top to bottom → brand mark "Aura", **New chat**, Today, Chats with up to 5 recent chats and "All chats", Library, Automations, Assistants, Inbox with a number badge, then a divider, Settings, and the account row at the bottom showing your name and "Theme: automatic".
2. [SHELL-01] Check the old labels are gone → no "Conversations", "Agents", "Personas", "Documents", "Artifacts", "Approvals", "Notifications" or "Integrations" in the sidebar.
3. [SHELL-01] Look at the current page → Today is highlighted (accent-tinted background) and is the only highlighted item.
4. [SHELL-01] Click **New chat** → opens a new, empty chat (/conversation) with the welcome and starter prompts.
5. [SHELL-01] Click a recent chat → that chat opens (/conversation/:id) and the chat row is highlighted under Chats.
6. [SHELL-01] Click **All chats** (and separately, **Chats**) → the Chats list page (/conversation).
7. [SHELL-01] Click **Library** → opens on Files (/documents) the first time. Switch to Research, go to Today, click Library again → it reopens on Research (last used tab).
8. [SHELL-01] Click **Automations** → Reminders tab (/reminders), or the last used Automations tab.
9. [SHELL-01] Click **Assistants** → All assistants (/agents), listing "Lantern Row planner", "Trip scout" and "Reading companion".
10. [SHELL-01] Click **Inbox** → Needs you (/approvals) when something waits for approval. The badge number equals the number of waiting approvals.
11. [SHELL-01] Click **Settings** → /settings, Appearance tab.
12. [SHELL-01] Click the account row at the bottom → the account menu opens (see SHELL-05).
13. [SHELL-01] Hover a recent chat whose title is too long → the title ends in "…" on one line and the full title shows as a tooltip.
14. [SHELL-01] Resize the window to 800px tall → the whole sidebar fits with no scrollbar inside it (at most 5 recent chats).
15. [SHELL-01] Reload with Slow 3G → the recent-chat rows show grey skeleton rows while the other links are already usable.
16. [SHELL-01] *(setup)* Make the chat list fail → a quiet line "Recent chats didn't load." under Chats. Every other link still works, and there is no red banner.
17. [SHELL-01] *(setup)* Account with no chats → under Chats only "All chats" shows, no empty-state message.

## SHELL-02 · Sidebar collapsed to icons

18. [SHELL-02] At 1280px, click the collapse button in the sidebar → the sidebar becomes a narrow (72px) icon rail and the page content gets wider.
19. [SHELL-02] Hover each icon → a tooltip shows its label (Today, Chats, Library, Automations, Assistants, Inbox, Settings). The Inbox badge stays on its icon.
20. [SHELL-02] Click an icon → goes to the same route as in the expanded sidebar. Click the New chat icon → new chat.
21. [SHELL-02] Click **Expand sidebar** → the full sidebar returns. Reload the page → it stays the way you left it.
22. [SHELL-02] Resize to 1024px → the rail shows automatically. Click Expand → the full sidebar opens **over** the page with a dark scrim.
23. [SHELL-02] With the sidebar open over the page, press Esc → it closes. Open it again and click the scrim → it closes.
24. [SHELL-02] Look at the rail at 1024px → it has no button for a chat library overlay (no search panel opens from the rail).

## SHELL-03 · Phone top bar (375px)

25. [SHELL-03] At 375px wide, look at the top of any page → no sidebar. A 56px top bar with a menu icon (left), "Aura", the Inbox icon with its badge, and a + New chat button.
26. [SHELL-03] Tap **Aura** → goes to Today.
27. [SHELL-03] Tap the Inbox icon → Inbox › Needs you (/approvals).
28. [SHELL-03] Tap **+ New chat** → new chat, full screen.
29. [SHELL-03] Tap the menu icon → the navigation drawer opens (SHELL-04).

## SHELL-04 · Phone navigation drawer

30. [SHELL-04] Open the drawer at 375px → full-height panel from the left, the same list as the desktop sidebar (New chat, Today, Chats + recent chats + All chats, Library, Automations, Assistants, Inbox badge, Settings, account row), page dimmed behind a scrim.
31. [SHELL-04] Tap items in the drawer → each row is at least 44px tall and easy to hit.
32. [SHELL-04] Tap **Library** in the drawer → Library opens and the drawer closes.
33. [SHELL-04] Open the drawer and tap the Close (X) button → it closes and focus returns to the menu button.
34. [SHELL-04] Open the drawer and tap the scrim → it closes. Open it again and press Esc (with a keyboard) → it closes.
35. [SHELL-04] Turn the phone sideways (or set 375 × 500) → the drawer scrolls and the account row stays at the end of the list.
36. [SHELL-04] Reload with Slow 3G and open the drawer → recent chats show skeleton rows, the other links already work.

## SHELL-05 · Account menu

37. [SHELL-05] Click the account row → a menu (about 300px wide) shows your name and email, "Theme" with **Automatic**, **Light**, **Dark** side by side, then **Settings** and **Sign out**.
38. [SHELL-05] Choose **Dark** → the whole app turns dark at once, no reload. The account row reads "Theme: dark".
39. [SHELL-05] Choose **Light** → the app turns light at once. Reload → it stays light.
40. [SHELL-05] Choose **Automatic** → the app follows your computer's light/dark setting. Change the OS setting → Aura follows.
41. [SHELL-05] Open the menu and click **Settings** → /settings.
42. [SHELL-05] Open the menu and press Esc, then open it and click outside → it closes both times.
43. [SHELL-05] *(setup)* Make the theme save fail, then change theme → theme still changes, and the menu shows "Couldn't save to your account. Theme still applies on this device."
44. [SHELL-05] *(setup)* Account with a very long name and email → both truncate with "…" and the menu does not get wider.
45. [SHELL-05] Click **Sign out** → the signed-out screen with "You're signed out. Nothing is left open on this device." and **Sign in** (SHELL-07). No confirm dialog.

## SHELL-06 · Conversation library overlay (retired)

46. [SHELL-06] At 1024px and at 1280px, look for the old conversation library panel (search + filter popover over the page) → it does not exist anywhere in the shell.
47. [SHELL-06] Open All chats → search, filters, Load more and each row's … menu (Rename, Pin, Archive, Details) are on the Chats list page (/conversation) instead.

## SHELL-07 · Signed out / Sign in

48. [SHELL-07] Signed out, open http://aura.localhost:4200/documents → first "Checking your session…", then a centred card with no sidebar: "Sign in to Aura", "Pick up where you left off. You'll sign in on your Aura sign-in page, then come straight back here.", **Sign in**, and "Your chats, files and automations stay private to your account."
49. [SHELL-07] Click **Sign in** and sign in → after the sign-in page you land back on /documents (the page you asked for), not on Today.
50. [SHELL-07] Cancel or break the sign-in page *(setup)* → back in Aura: "Couldn't sign you in. The sign-in page didn't finish. Nothing changed." + **Try again**. Try again goes back to the sign-in page.
51. [SHELL-07] *(setup)* Sign in with a non-owner test account → "This Aura belongs to someone else" / "You're signed in as <that email>. Sign in with the owner's account to continue." with **Use a different account** and **Sign out**. No raw 403 or error code.
52. [SHELL-07] On that screen click **Use a different account** → the Aura sign-in page. Click **Sign out** instead → the signed-out card (step 48).

## SHELL-08 · Session ended mid-use

53. [SHELL-08] Open a chat, type a message but don't send it, then end the session → one strip at the top: "Your session ended. Sign in again; your draft is kept." (or the page variant "Your session ended. Sign in again to see your chats. Nothing was changed, and your draft is kept.") + **Sign in again**.
54. [SHELL-08] Look at the page below the strip → there is no second "session expired" card or "Live updates paused" pill. Send is disabled with "Sign in again to send. Your draft stays here." and confirm buttons say "Available after you sign in again."
55. [SHELL-08] Click **Sign in again** and sign in → back on the same chat with your draft still in the box, toast "You're signed in again. Live updates are back."
56. [SHELL-08] *(setup)* Make a page answer "forbidden" (403) instead → the No permission page (SHELL-12), not the session strip.

## SHELL-09 · Couldn't load Aura (startup failure)

57. [SHELL-09] Reload with Slow 3G → a boot skeleton with "Loading Aura…". After about 8 s it adds "Still loading…".
58. [SHELL-09] *(setup)* Stop the Aura API, reload → no sidebar, "We couldn't load Aura", "Nothing was lost. Aura's server didn't answer; this is usually over in a minute." + **Try again**.
59. [SHELL-09] Open **Details** → shows only a reference code and time (like "Reference: boot-XXXXXX · 26 Nov 14:05"), no stack trace.
60. [SHELL-09] Start the API again and click **Try again** → the boot skeleton, then the app loads normally.

## SHELL-10 · Unknown address

61. [SHELL-10] Open http://aura.localhost:4200/this-page-does-not-exist → you land on Today (address shows /today) with toast "That page doesn't exist. You're on Today."
62. [SHELL-10] Check old addresses still work → /documents, /artifacts, /personas, /notifications, /integrations each open their page (under the new names), with no toast.

## SHELL-11 · Offline and live updates

63. [SHELL-11] Open Inbox and go offline → one strip at the top: "You're offline. Your draft is still here. Aura will catch up when you're back." No per-page "Live" or "Reconnecting" chips.
64. [SHELL-11] While offline, look at Approve / Decline on a "Weekly order check" or "Trip packing nudge" approval → disabled, with "Available when you're back online" under them.
65. [SHELL-11] Go back online → briefly a quiet "Reconnecting…" strip, then the strip disappears and lists refresh once. No toast announces it.
66. [SHELL-11] *(setup)* Stop the live-updates stream → "Live updates paused. New approvals and updates won't appear until this reconnects." + **Retry live updates**.
67. [SHELL-11] Restore the stream and click **Retry live updates** → the strip disappears.

## SHELL-12 · No permission (page level)

68. [SHELL-12] *(setup)* As a non-owner, open /approvals → the Inbox header and tabs stay, and the content says "Only the owner can see this", "Needs you holds decisions about the owner's assistants and data. Ask the owner if something is waiting on a decision." + **Back to Today**. No Try again button.
69. [SHELL-12] *(setup)* As a non-owner, open the Settings › Advanced address directly → "Only the owner can see this", "Advanced settings change how Aura works for everyone. Ask the owner if something here needs changing." + **Back to Today**. (Design note: W2ConnStatesSettings says a direct link shows Appearance instead. Record which one you see.)
70. [SHELL-12] Click **Back to Today** → Today.
71. [SHELL-12] *(setup)* As a non-owner, open /integrations → not blocked: the calendar card shows status only, with "Ask the owner to connect or change calendars."

## SHELL-13 · Toasts

72. [SHELL-13] On Today, tick off a reminder → a toast bottom right: "Done: "<reminder title>". Undo". It disappears after about 5 s.
73. [SHELL-13] Tick another, then click **Undo** in the toast → the reminder is back to not done, and a toast "Undone" shows.
74. [SHELL-13] Trigger a toast and hover it (or Tab into it) → it stays while hovered or focused, then leaves about 5 s after you move away.
75. [SHELL-13] Trigger 4 toasts quickly (for example archive and unarchive chats) → at most 3 show, newest at the bottom, oldest leaves first.
76. [SHELL-13] Trigger a toast with a very long title (for example save a long answer to Made by Aura) → text clamps to 2 lines. The action link (Open, See progress) goes to the page it names.
77. [SHELL-13] Click a toast's Close (X) → it closes at once.
78. [SHELL-13] At 375px, trigger a toast in a chat → full width, sitting above the composer (not covering it). Close is 44 × 44 and Undo / See progress are 44px tall.

## SET-01 · Settings › Appearance

79. [SET-01] Open /settings → page title "Settings", subtitle "How Aura looks, what it can read, and options for experts.", tabs **Appearance** · **Connections** · **Advanced**, Appearance selected.
80. [SET-01] Look at the Theme block → "Theme" / "Changes right away on this device." and three cards: "Automatic · Follows your device", "Light · Always light", "Dark · Always dark", using the same names as the account menu.
81. [SET-01] Pick **Dark** → the app turns dark at once and "Saved" shows next to the control. Open the account menu → Dark is selected there too.
82. [SET-01] Reload with Slow 3G → field skeletons while the tab title and tabs stay.
83. [SET-01] *(setup)* Make the save fail → "We couldn't save that. Your theme still applies on this device." + **Try again**, and the new theme is still applied.
84. [SET-01] At 375px → one column, the three theme cards stack, nothing is cut off.

## SET-02 · Settings › Connections tab

85. [SET-02] Click the **Connections** tab → address becomes /integrations, the Settings title and the same tabs stay, Connections is selected.
86. [SET-02] Look at the card → "Google Calendar" with a status (Connected · "N calendars · Aura can read, never change, your events." + **Manage**, or not connected + **Connect Google Calendar**).
87. [SET-02] Click **Manage** → /integrations/calendar, Settings title and tabs still shown, Connections still selected.
88. [SET-02] From /integrations click **Appearance** and **Advanced** tabs → each opens the matching Settings tab.

## SET-03 · Settings › Advanced

89. [SET-03] Click **Advanced** → "Technical options" with "Default model for new chats" (a select, with the hint "Used when an assistant doesn't pick its own. If a chat says its model is missing, choose one here.") and a **Show technical details** switch ("Adds IDs, version numbers and run status to pages, for troubleshooting.").
90. [SET-03] Change the default model → "Saved" appears next to the field. Reload → your choice is kept.
91. [SET-03] Turn on **Show technical details**, then open an assistant such as "Trip scout" → IDs, version numbers and run status now show. Turn it off → they hide again.
92. [SET-03] Look below → a Memory block with **Open memory options**, and an Observatory block "See how Aura is running" with **Open Observatory (opens in a new tab)**.
93. [SET-03] Click **Open memory options** → /memory/settings (Assistants › Memory › Options).
94. [SET-03] Click **Open Observatory** → a new browser tab opens the Observatory Health page (http://observatory.localhost:4300). The Aura tab stays where it was.
95. [SET-03] *(setup)* Make the model save fail → under the field: "We couldn't save the default model. Chats keep using <current model>. Try again". Other fields still work.
96. [SET-03] *(setup)* Open a chat whose assistant's model is missing and click the fix link in the error → lands on this tab with Default model focused.
97. [SET-03] *(setup)* As a non-owner, open /settings → no Advanced tab at all.

## SET-04 · Settings › Account

98. [SET-04] On the Appearance tab, look at the Account block → your initial, name, email, "Signed in on this device" and **Sign out**.
99. [SET-04] Click **Sign out** → no confirm dialog, straight to the signed-out screen "You're signed out. Nothing is left open on this device." + **Sign in**.
100. [SET-04] *(setup)* Make sign-out fail → inline under the account: "We couldn't sign you out. Close this browser window to be safe, or try again".
101. [SET-04] *(setup)* Account with a very long name and email → both truncate with "…" and the block keeps its width.

## Cross-cutting checks

**375px phone width**
102. [SHELL-03] On Today, Chats, Library, Automations, Assistants, Inbox and Settings at 375px → no sideways scrolling of the page (try a two-finger swipe left).
103. [SHELL-04] On every page above, the drawer opens from the menu, and nothing behind the scrim can be clicked while it is open.
104. [SET-01] On Settings, Library, Automations, Assistants and Inbox at 375px → the tab strip scrolls sideways inside itself, the selected tab is visible, the page itself does not scroll sideways.
105. [SHELL-13] At 375px, toasts and the offline / session strips fit the width with text wrapping, not cut off.

**Light and dark**
106. [SHELL-05] Switch to Dark and walk through sidebar, drawer, account menu, Settings, sign-in, startup error, offline strip and toasts → no white boxes, no dark text on dark backgrounds, no hard-coded light colours left.
107. [SHELL-01] In both themes, the selected nav item, the Inbox badge and the focus ring are clearly visible against the sidebar.
108. [SHELL-04] In Dark, the drawer and dialog scrim is darker than in Light and the page behind is clearly dimmed.
109. [SET-01] In both themes, muted text (subtitles, "Theme: automatic", hints) is readable (run a contrast checker, for example DevTools › Inspect › contrast: at least 4.5:1).

**Keyboard only (put the mouse away)**
110. [SHELL-01] From the top of Today press Tab → a "Skip to content" link or the first sidebar item gets focus first, then focus moves down the sidebar in visual order, then into the page.
111. [SHELL-01] Every focused item shows a visible blue focus ring (2px, with a gap), in both themes.
112. [SHELL-02] Tab to the collapse / expand button and press Enter → the sidebar collapses / expands. Tabbing to a rail icon shows its tooltip.
113. [SHELL-05] Tab to the account row and press Enter → the menu opens with focus inside it. Arrow keys move between items. Esc closes it and focus returns to the account row.
114. [SHELL-04] At 375px, Tab to the menu button and press Enter → the drawer opens, Tab stays inside the drawer, Esc closes it and focus returns to the menu button.
115. [SET-01] On /settings, Tab to the tab strip → arrow left/right move between Appearance, Connections and Advanced. Tab moves into the tab content.
116. [SET-01] In the Theme choice, the arrow keys move between Automatic, Light and Dark, and the theme changes as you move.
117. [SHELL-13] Tab into a toast → it stops its timer, Undo and Close can be reached and used with Enter.

**Reduced motion**
118. [SHELL-04] Turn on reduced motion (Windows: Settings › Accessibility › Visual effects › Animation effects off, or DevTools › Rendering › prefers-reduced-motion) → the drawer and expanded sidebar appear without sliding, and the menu without animation.
119. [SHELL-01] With reduced motion on, skeletons don't shimmer, and toasts appear and leave without sliding.

**Screen reader** (Windows Narrator: Ctrl + Win + Enter, or NVDA)
120. [SHELL-01] The sidebar is announced as navigation "Main", the recent chats as "Recent chats", the current page as "current page", and the Inbox link as "Inbox, N need you".
121. [SHELL-03] On the phone top bar: menu button "Open menu" (announced as collapsed / expanded), brand "Aura, go to Today", "New chat", and the Inbox icon with its count.
122. [SHELL-04] The drawer's close button reads "Close menu".
123. [SHELL-05] The account row reads "Account, <your name>", the menu is announced as a menu, the theme options as a group "Theme" with the selected one announced.
124. [SET-01] The Settings tabs are announced as tabs ("Settings sections"), with the selected one announced.
125. [SHELL-13] A new toast is read out without moving focus. Offline, session-ended and startup messages are read out when they appear.
126. [SHELL-09] Skeletons announce "Loading …" (busy) instead of reading empty boxes.
