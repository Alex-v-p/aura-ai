# Backend assumptions behind the design

What each area's boards assume about the backend, as the designers found it in the code. Check the ones your slice touches before building: where an assumption is wrong, the design shows the honest fallback state (for example "Not tracked yet") rather than inventing data.

## Today

- Snooze: RemindersApi has no reschedule or update for a single reminder (only complete/cancel). It needs a new endpoint; for a repeating reminder, skipNextSeriesOccurrence is the nearest existing call.
- Undo after ticking a reminder done: complete is final and there is no reopen endpoint. Undo is assumed to be a 5-second client-side delay before calling complete.
- Ticking a repeating reminder 'done for today' assumes a way to complete one occurrence. Today only pause, resume, skip-next and cancel exist for a series.
- Inline approve on Today assumes it is acceptable to load the approval detail (ApprovalStore.inspect) from Today, because canDecide requires a reviewed detail. Decline has no reason field because the reject API takes only the version.
- Memory suggestions on Today come from the memory candidates queue (/memory/candidates). This is a new data source for daily-action, and Undo assumes a candidate can be restored after accept or reject.
- Running now card: assumes Today can read the tasks list, which is a new data source. Failed/done rows lingering 1 hour is a client rule.
- Morning briefing card: assumes Today can read the latest briefing occurrence with a one-line summary and its delivery status.
- Pick up cards mix in research runs with source counts, and map run statuses to words (Answering / Needs you / Stopped). Today only conversations are loaded.
- Ask box: assumes a new chat can be created with a first message, an attached file and research mode in one step from Today.
- Calendar: 'Show N more' and showing the original time for an event in another time zone use existing projection fields (eventTimeZone, spansMultipleDays). No new API is needed.

## Chat

- Pinned flag on a conversation, with pin/unpin and pinned-first ordering in the list and sidebar.
- Save an answer to Made by Aura (artifact from a single assistant turn), also allowed on archived chats.
- All chats at /conversation?view=all: the existing conversation list API with search, assistant, date range, archived, model and latest-run-status filters, paged by 50.
- A per-chat assistant label and a 'currently answering' status in the conversation summary (for the list and the sidebar dot).
- The research card's 'Open research' links to /research/:id. This assumes research detail can be resolved from the task ref (the code links /tasks/:id today). It also assumes step N of M, sources read, and a time estimate are available from the task snapshot.
- Expired/declined/failed states and in-card date/time change for the reminder confirmation card (in-card edit may need an approval-payload update endpoint).
- A 'Stopped early' state with Continue: assumes continuing a stopped or partial answer is possible as a new run on the same branch.
- Search inside the Add files picker (Files and Images tabs). The limits shown come from the code: 8 attachments per message, 4 images, 25 MB per image, 100 MB per document.
- A memory activity item showing source chat names and saved dates (provenance as plain text), plus memories saved from the current answer.
- A '(version N)' label for assistants in Details (advanced), derived from the agent revision.
- Someone else's chat may return a different status (403 vs 404), but the page shows identical 'We can't find this chat' copy either way. No separate UI state is needed beyond telling the two responses apart in logs.

## Library

- ResearchSummary has no question text: list rows and tombstones show the question, which needs an extra field or a lookup.
- Research report summary and key findings are assumed to come from the linked report artifact. The research detail only has citations.
- 'Made from research X / chat Y' titles: artifact lineage only has taskId and conversationId, so the titles need a lookup.
- Plain-language reasons for files Aura couldn't read (reader stopped partway / reader_timeout as retryable, password-protected as not retryable) assume a mapping from DocumentFailure.code values plus its retryable flag; the codes shown are invented examples.
- Use in chat and Ask a follow-up in chat assume a new chat can open with a document or report attached.
- Web research turned off on the home page assumes the settings tell the page that web research is off. Today only per-task failureClass provider_disabled exists.
- Keep going's '+4 / +10 / as much as allowed' choices are worked out on the device as new cumulative limits and sent with extend.
- Time estimates ('about 2 minutes left', 'usually under a minute') and the 'just added' source marker assume the progress stream sends timing and source events.
- Full view and older version use preview(id, revision) and download for a revision. The full view renders Markdown even though the code shows plain text today.
- Search excerpt highlighting is done on the device. The API returns plain excerpts only.
- Research 'Try again' starts a new research prefilled with the same question and settings. There's no retry endpoint.
- The research maximums shown (Standard: 15 min, 30 sources, 40 searches, 10 pages, 60 thinking steps; Deep: up to 60 sources) are examples used consistently across boards. The real maximums come from what the server's settings allow.

## Assistants and personalities

- 'Used in N workflows' on assistant cards, the Used in section and the turn-off panel need a workflows-by-assistant lookup. The code has no data source for this.
- Read-only views for non-owners assume a role or owner concept beyond plain 401/403. Today the code only resets the session on 401/403.
- 'Aura's default voice' when no personality exists assumes creating an assistant without a personaRevisionId is allowed. Today the draft requires one.
- The New personality round trip (back to New assistant with it picked) needs a return-URL or draft handoff in the frontend router.
- Undo after turning an assistant or personality off is a second setStatus call. It can fail on a version conflict.
- 'Load latest, keep my edits' on version conflict is a client-side reapply of the draft onto the latest version. The server only rejects stale versions.
- Highlighting changes in Compare is a client-side text diff. The code shows both texts with no diff.
- The 'What changed' summary per History version (instructions, personality) is computed client-side by comparing neighbouring revisions.
- Loose/Balanced/Strict and Small to Largest map to fixed threshold and context-fraction values. The backend stores raw numbers, and those stay visible under 'Exact values'.
- The search box and 'N of M match' in the fallback picker run on the client over the agents list.
- Paging tool and memory policy versions 50 at a time, and assistant history with Load more, assume list endpoints that page. Today they return all items.
- 'Turned-off personalities aren't listed' in the picker uses activePersonas, which already exists. Garden planner (turned off) can be picked as a fallback memory source, on the assumption that retrieval ignores agent status.

## Memory

- Group by topic (MEM-01): no topic field exists on memories. It needs a derived topic or category, or a fallback to grouping by type (kind).
- Consent toggle 'Let Aura remember things from chats' (MEM-24): no such setting exists in the API; only model configuration does.
- Undo after Turn off, Archive or Keep assumes the reverse status change is allowed right away. Undo after Keep needs a way to un-approve, or to archive the new memory.
- Status menu counts (Active 35, Not used lately 2, Turned off 2, Archived 1, All 40) assume a per-status count; the list API is cursor-paged with no totals. 'Showing 8 of 35', '40 memories', '212 memories' and 'Showing 20 of 46' assume a count too. 'All' means every non-historical status; replaced and contradicted memories are added only by the More filters toggle.
- Memory search progress '16 of 40 memories' assumes the embedding rebuild reports done/total counts.
- 'Last used: Yesterday, in <chat>' on memory details assumes recall/usage tracking is exposed per memory.
- 'Saved from a chat', 'Pinned by you' and 'Turned off by you' history entries assume lifecycle and pin events are returned; today the API returns only content revisions.
- Memory sources show the chat title, a message quote and a deep link. Provenance returns only type, evidence and sourceId, so chat titles and message deep links must be resolved.
- Suggestion list pills (Personal, Updates a memory) and 'Suggestion 2 of 4' assume sensitivity and action on the summary, plus a total count. Bulk 'Select all (48)' across pages assumes a total or a server-side select.
- Don't keep reason chips send the chip label as the required reason text; Bulk Don't keep sends 'Not worth keeping'.
- Delete forever: the UI asks for DELETE while the client still sends the required 'PURGE MEMORY' phrase.
- Selected suggestion in the URL (/memory/candidates?selected=:id) is frontend routing only.
- Link picker searches memories by text using the existing list API (q filter).
- MEM-28/MEM-29 (assistant memory policy and earlier versions) use the Assistants area design, W2AsstMemory. Their backend assumptions (create policy revision then attach, word levels mapped to thresholds) are tracked under ASST-16 to ASST-19.

## Tasks

- Step timeline (named steps with times, 'step n of m', counts like '6 of 12 read'): the task API only returns stage + progress. Steps must come from a frontend mapping per source kind (for example the ResearchStage enum) or from a new steps field.
- The list row shows the task's name and a plain line, but DurableTaskSummary has no displayLabel (only the detail has one). The list needs displayLabel, or a stage-to-words mapping, in the summary.
- The 'Done' chip means status completed + canceled, and 'Running' means queued + running + waiting + unknown. The list API takes a single status, so it would need multi-status filtering, or the client makes several calls.
- Running and Failed chip counts, and the 'Showing 10 of 64' total: the page response has no counts or total.
- Advanced shows 'Attempts' and a 'Reason code', which are not in DurableTaskDetail. It also shows only createdAt/updatedAt; there are no queued/started/finished timestamps.
- Plain failure reasons with numbered next steps, and choosing the primary action per reason ('Upload a new copy' for an encrypted file, 'Try again' for a timeout): failureClass and recoveryAction are free strings today. This needs a stable code-to-copy mapping that also says whether retrying can help.
- 'Upload a new copy' opens the Library › Files upload (/documents) and starts a new document task. It does not replace the failed task's stored file.
- Retry-refused reasons ('its question was deleted') are not returned. The receipt only says rejected, so the copy needs a reason code or must fall back to a generic line.
- The 'Waiting for your OK in Needs you' line and the 'Review in Needs you' menu item: a link from task to approval id is not in the task API.
- Opening workflow runs, briefings and memory options from a task: resolveTaskSource only routes research and documents today. 'Open past briefing' and 'Open workflow run' show only once those routes are verified. Otherwise they fall back to 'Go to Briefings' / 'Go to Workflows'.
- 'Open in Made by Aura' plus the 'Made: …' line: artifactRefs exist, but an artifact title is not part of the task detail.
- Date filters are per-day pickers, mapped to updatedFrom/updatedTo datetimes (start and end of day).

## Reminders and briefings

- Reminder update endpoint (content, dueAt, timezone) for Edit and Snooze; RemindersApi has no update for one-off reminders.
- Undo after Save reminder deletes the new reminder and hides it from History; no undo or delete-forever endpoint exists today.
- Undo after Mark done or Pause needs an un-complete call or a resume call. Pause-undo maps to resume; un-complete does not exist.
- Briefing update endpoint (name, time, assistant, sources) for Edit briefing; BriefingApi has none.
- Manual 'Get one now' trigger on a schedule, plus a 'Preparing' occurrence the page can poll.
- 'Keep the dates, remove the text' for all past briefings is a bulk result delete; today only per-result deleteResult exists.
- Delete briefing combining schedule and history in one dialog runs deleteSchedule and then deleteHistory; the 'Only partly done' state (schedule gone, history left) with Try again assumes the client can retry deleteHistory after the schedule is deleted.
- Past-briefing one-line summaries in the list (e.g. '4 events, the dentist overlaps the team call') assume a short summary on the occurrence or result; today the list has only status, date and completeness.
- Repeating-reminder 'Finished' status, the 'Not marked done' wording for fired occurrences and counts like 'Showing 6 of 12' assume totals that the cursor APIs may not return.
- Assistant eligibility reasons ('uses tools', 'turned off') assume the picker can tell why a revision is not eligible; code only filters by a pinned tool policy.
- Calendar row details ('9 events this week', 'shared with Sam') and file sizes in the briefing checklists may not be in the source list responses.
- Briefing form defaults (07:30, default assistant, device timezone) differ from the code's current 08:00 and empty timezone.

## Workflows

- Workflow list cards show the trigger, the step count and the last run with its status. The list endpoint returns only name, status and updatedAt, so the cards need per-workflow run data or a summary field.
- Versions panel: the API has getRevision only, with no list of revisions, no per-version run counts and no record of when a version was deleted.
- 'Ask me first' shows you a chosen value ('the summary from step 1'). The owner_approval step has no mapping in the current model.
- Run inputs use a friendly question ('Notes for this week'). The backend needs identifier names, so the design assumes the name is made from the question automatically.
- The step name / title on each step card has no field in the current step model.
- A workflow description under the title and on the cards has no field in the current model (only displayName).
- Run now takes date and time in local time with the time zone shown. The frontend must convert this to an RFC 3339 instant.
- 'Edit as new draft' on a stopped (retired) workflow assumes cloneDraft is allowed after the workflow is retired.
- Run history paging ('Show older runs') assumes listWorkflowInstances supports paging or returns a total count.
- Step result text ('What it made') and per-step start and finish times assume the instance response holds readable output. Today it is a generic key/value result.
- Assistant picker 'Create new assistant' coming back with the new assistant picked needs a return path from the Assistants form.
- Turned-off assistants are listed but disabled. The current code filters them out entirely.
- Undo after removing a step and the 'Step N removed' toast are client-side only.
- Save model: 'Draft not in use yet' versus 'Unsaved changes' assumes the client can tell a stored draft (store.draft() exists, newer than the published revision) from local edits not yet sent with updateDraft. 'Draft saved today 15:40' needs the draft's updatedAt.
- 'Clear this run?' with several parts ticked runs the separate deleteScope calls one after another (result, history, checkpoints, then terminal_instance_state last). There is no single 'delete everything' call, so a failure partway leaves a partly cleared run.
- The 'Partly cleared' Run history row assumes listWorkflowInstances (or a new endpoint) still returns runs whose state was cleared, along with which scopes remain. Today the remaining-scopes panel only exists in memory right after the state deletion (store.terminalDeletionTarget).
- Starting (instance 'queued') and Cancelling… (cancel_requested) are shown from instance status. The Expired step state and its 'stopped Thu 26 Nov, 16:03' time assume the step status 'expired' and a settledAt time.

## Inbox

- Mark all as read: there is no bulk acknowledge endpoint (NotificationsApi has only acknowledge(id, expectedVersion)), so either add one or loop per item. The progress and partial-failure states assume the loop.
- Opening an update marks it read automatically, and the row leaves Unread when the panel closes. Today's code only marks an update read through an explicit Acknowledge, so this needs a frontend change (call acknowledge on open).
- Update titles and subtitles name the source, e.g. '“Friday wrap-up” has an update · step 4 finished' and the reminder text. Workflow notifications carry only IDs (the code shows 'A workflow update is available'), so the workflow name has to be looked up from the workflows API. Reminder text needs a reminder fetch for every list row, not just the open one.
- The workflow step request shows a step list (Step 1 Collect this week's calendar events, Step 3 An assistant writes your summary…). The approval proposal has only stepOrdinal and nextStepKind, so the step labels and total count need a lookup of the workflow revision's step definitions.
- 'Who asked' shows the chat title, e.g. 'in the chat “Plan for the garden shed”'. Reminder approvals carry only conversationId, so the title needs a conversation lookup.
- Decided rows show a decided time. The API has updatedAt but no separate decidedAt, so the design uses updatedAt.
- 'Only the owner can decide', 'Waiting for the owner' and the 403-on-decide notice assume a viewer who can read but not decide. Today any 403 blocks reading entirely, so these states only apply if shared or read-only access is added.
- Waiting is sorted by expiresAt, soonest first, across the loaded pages. Decided and Updates are grouped by day on the client, from updatedAt and deliveredAt.
- Research notifications exist in the API union (ResearchNotification), but neither the current page nor this checklist covers them. No row or panel was designed for them.
- Cross-area follow-up for the Today board owner: Today shows one approval card, but its badge says 2. It should add the 'Order timber for the shed' card. Approve toast wording is agreed as 'Approved. “Friday wrap-up” will continue.' (Today links View, Inbox links See decided).

## Shell, connections and settings

- CONN-12 Advanced shows Google account email, granted permission, and a connection ID; CalendarConnection today only has status, readsEnabled, selectedCalendarCount, connectedAt, updatedAt, lastError, availableActions.
- CONN-13 'Used by' needs a list of briefings that read a given calendar; there is no briefings-by-calendar join in code today.
- CONN-05 '3 of 5 calendars' needs the total calendar count next to selectedCalendarCount (available only after listing calendars).
- CONN-09 'You can try again in a minute' assumes the client knows how long to wait (a Retry-After or similar); today the error only carries recovery 'wait'.
- CONN-10 New tag on newly found calendars assumes the client can tell calendars discovered since the last visit; the calendar list has no 'new' flag today.
- SHELL-05 / SET-01 'Saved' and 'couldn't save to your account' assume the theme is saved server-side; today it is localStorage only.
- SET-03 'Default model for new chats' assumes a saved per-account default model setting (models listed: Qwen 2.5, Llama 3.2 from fixtures).
- SET-03 'Show technical details' assumes an app-wide preference flag that pages read to reveal IDs and revisions.
- SET-04 / SHELL-05 show the signed-in display name and email; the frontend has no current-user profile endpoint in the shell today.
- SHELL-07 'This Aura belongs to someone else' needs the auth flow to tell a non-owner session apart from an unauthenticated one.
- SHELL-08 / SHELL-11 assume one shell-level session and live-stream status (401 and stream state) instead of per-store notices.
- SHELL-09 Details shows a support reference code; assumes boot failures return a trace or reference id.
- SHELL-12 on Settings › Advanced assumes /settings can answer 403 for the Advanced tab for non-owners.
- CONN-03 'unsafe return blocked' assumes the callback rejection (category callback_rejected) is surfaced to the page as a distinct error.

## Observatory: Health and shell

- Account menu theme switch (Auto/Light/Dark) for the Observatory: the code has no theme toggle today; the choice is assumed to be stored per device on the frontend.
- 'Open Aura' in the account menu needs a configured Aura app URL in the Observatory frontend.
- Router-based routes (/health, /problems, /problems/:runId, …), old-link redirects and a not-found route: the code switches pages with a signal today and has no router.
- 'Run not found' assumes a run lookup can return a distinct not-found result. No retention period is stated in the copy.
- 'Answers today', 'failed today' and 'words by model, last 7 days' need summary queries over runs and analytics (already flagged in ObsStructure).
- 'Storage failures today', 'Accepted today' and 'Duplicates today' need daily counts. The code only has lifetime ingest counters (overview.ingest.counts), which ObsStructure replaces with 'today' figures.
- Verdict rules read 'failed in the last hour' and 'serious alert open' from runs and alerts. The current health snapshot only has health state, lag, backlog and heartbeat.
- A per-tile 'Not available' state assumes each Health section loads separately. Today one overview snapshot feeds all of them.
- 'We'll keep trying every 30 seconds' on the first-load error assumes automatic retry. Today Retry is manual.
- Rejection reason labels and codes beyond 'malformed' and 'duplicate' (unsupported_version, payload_too_large, missing_run, clock_skew, forbidden_field) are illustrative. The real list is the backend's fixed set of reason codes.
- The 'every 30 minutes' snapshot interval is illustrative. The table shows the snapshots the history page returns, and the trend shows up to 12 (historyTrend().slice(0,12)).
- Error reference codes like obs-7f31c2 under Technical details assume a sanitized request reference is available.
- Cost needs input tokens and a model price list (not shown in the UI; listed in ObsStructure).

## Observatory: Problems

- Chat and job titles on run rows (e.g. 'Reply failed in "Energy contract comparison"') are not in the content-free RunPage/RunDetail contracts. They need a safe title projection or a fallback such as 'Chat answer · 10:42'. The Observatory must not store chat text, so this may need an ADR.
- The Slow tab needs a defined rule. The design proposes chat answers over 20 s, excluding research and workflows, plus a slow-runs query or filter that the runs API lacks today.
- Grouping Failed runs by kind of error, and the plain story on What happened, use the error kind only. A per-run safe error message (backend gap M) is still missing.
- The run filter pickers need lists of known parts of Aura, models and deployments, with run counts per part. Code accepts free-text ids only.
- Tab counts per When period (failed, slow, firing alerts, open incidents) need count or summary queries for that period. The header Problems badge counts failed answers in the period only, matching ObsHealth.
- Plain names for alert rules ('Slow answers in the last hour') and an observed value with units assume readable rule names. Code shows rule.resourceId.
- The Compare headline sentence, the plain step names in 'Steps side by side' and the 'Versions in use' labels assume span names and marker values can be mapped to readable names. Raw names stay available as tooltips or under Advanced.
- 'The answer's 30 s limit' assumes the generation timeout is measured per answer and that its value can be read for display. The code exposes only the error kind (model_timeout).
- The 'No longer kept' state for a run outside retention assumes the API can tell 'not found' apart from 'expired or deleted'.
- The 'still counts' claim for activity charts on the Run not found board assumes analytics aggregates outlive run retention.
- Logs remain 'Not collected yet' (no log stream exists).

## Observatory: Quality

- Check suites and experiments have human-readable names ('Using tools', 'Using tools: qwen3:8b vs gpt-5'); the API has only IDs and versions. Experiment titles could be built from the suite name plus each version's model, but suites need a name or label field.
- Got worse examples and All changed questions show the question text with before/after answers. The code says raw case content is not displayed and content transfer is unavailable, so this needs a safe question summary per case.
- Plain measure names ('Right tool used', 'Answer quality', 'Your review', 'Answered fast enough', 'Exact answer') need a display label per metric key. The API exposes only keys like tool_call_match.
- Got worse compares with the last finished run of that check set ('compared with Tue 24 Nov, the last finished run') when the run just before it didn't finish. This needs a 'previous finished result' lookup per suite.
- Check job progress ('46 of 100 questions') is drawn as resultCount against the suite's case budget. There is no progress field.
- Run checks now fills the 8 runner fields (model, digest, deployment, seed, fixture/prompt/policy revisions) from the running Aura version. Today the owner must bind them by hand.
- Check history lists check runs with pass rates and filters by check set. Today it is a resource change log, kept as the 'Setup changes' chip. Pass rate per run needs a result summary (passed/total).
- The 'Owner approval ID' (authorizationRecordId) is said to come from Aura Settings › Advanced. Where owners get this ID is not defined.
- The plain-language job failure cause ('The model took too long to reply') assumes sanitizedJobCause maps to readable text.
- 'Live updates paused' shows the time of the last load ('loaded at 10:12'). The store does not keep a last-loaded timestamp today.
- Storage and cleanup shows record and file counts, size and oldest date before deleting check data. The delete API returns counts only after it runs.
- The hub's recent activity and summary counts (running jobs, trusted judges, baselines in use, 'got worse') are put together from several list endpoints. There is no summary endpoint.

## Observatory: More

- Plain part names (for example 'Calendar sync') are worked out on the client from the component ID. The raw ID is shown only as a tooltip on the name and as 'Exact ID' under Advanced.
- Parts 'Show 10 more' paging is client-side over the list the store already has. Today the code caps the list at 20.
- Part detail 'Last 12 hours' and the per-hour axis assume the health trend points carry hourly start times.
- Automations: per-workflow run history is not in the Observatory and is shown as 'Not tracked yet'. Error messages are shown as 'Not collected yet'.
- Activity charts split lines by model service (the provider group-by). Splitting by model name would need a new group-by.
- Saved views: the 'Saved' date column assumes SavedQuery has a created timestamp. Rename and delete are not supported and are labelled that way.
- Save view only stores what the backend accepts: measurement (operation duration, errors, queue wait) and period (15 min, 1 h, 24 h, 7 days). Grouping and area are not saved.
- User dashboards are created with one panel, as the code does. Adding panels shows as 'Not available yet'.
- Ready-made dashboard names, descriptions, panel counts and panel mixes ('Aura health' 5 panels, 'Recent runs' 3, 'Quality drops' 2) are illustrative. The real presets come from the service.
- Dashboard run and runs-with-steps tables show no start time, because run search items carry no timestamp. 'Open steps' appears only when the item has a traceId.
- Dashboard 'Quality drops' rows show the decision, evidence and created time only. The regression search item has no check name, so the check is reached through Quality.
- Alert rows show 'Since 09:40', and incident cards show 'Opened … from 2 alerts'. Both assume first-seen and created timestamps and linked alert IDs are in the API payloads.
- Quiet periods show an end time and an 'Ended' state, which assumes time-bounded suppressions report an expiry.
- Notes picker: listing recent runs, releases, experiments, quality drops and incidents by readable label needs lookups for each target type. Note rows show a readable target label rather than the raw ID.
- Storage: the record count comes from overview.observationCount. Cleanup results are only known in memory after a run in the current session, so there is no stored 'last cleanup' history.
- Alert rules have no editor or API in the frontend, so they are shown as 'Not available yet'.
