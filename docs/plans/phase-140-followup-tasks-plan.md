# Phase 140 (old 39B part 11, plan and mockup): follow-up tasks of the merchant assistant
Date: 2026-12-20. No code, no migration. The owner approved the mockup and the plan ("منظور ہے"). The code starts in phase 141.

## What the tool does
The assistant sets a short to-do for the shop's people on ONE conversation, for example "Call Ali about the refund", with an optional due time. The customer never sees it. The assistant can only CREATE tasks. A person finishes them; nobody edits, reopens or deletes a task.

## Mockup that was approved (text description)
A "Follow-ups (2 open)" section on the conversation screen, below the chat messages (web and phone):
- a line: "Tasks the assistant set for your team. The customer never sees them."
- each open task: title, then "Due tomorrow 10:00 · Assistant" (or "No due time · Assistant"), and a "Mark done" button;
- a finished task: title struck through, and "Done today by you";
- no open tasks: "No open follow-ups on this chat."

## Decisions approved by the owner
1. A task is always tied to one conversation.
2. The assistant only creates; a person finishes.
3. The shop sets a per-day count limit on the grant (like notes), no default.

## Split of the work
- Phase 141 (done): migration 57, table `followup_tasks`, function `private.ai_create_followup`, tool `followup.create`, privacy handler. Dormant: not grantable.
- Phase 142: the limit `max_followups_per_day` in the set-up contract and on both set-up screens (mockup first), so the tool becomes grantable.
- Phase 143: a route to list tasks and mark one done, and the "Follow-ups" section on both conversation screens (the mockup above).

## Decisions added in phase 141, to confirm
At most 20 open tasks per conversation; a due time from 5 minutes ago to one year ahead; the customer's erasure deletes the tasks on that customer's conversations.
