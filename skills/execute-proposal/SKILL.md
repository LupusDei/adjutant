---
name: execute-proposal
description: Carry out a proposal that the user accepted in Adjutant. Use when the user says "execute proposal", "implement this proposal" or "start on this proposal", or gives the id of an accepted proposal to work on.
---

# Carry out a proposal

`/execute-proposal <id>`

1. Read it with `get_proposal`. Read the comments with `list_proposal_comments` too, because what was agreed there counts.
2. Look at the code and work out how to do it. Ask the user about anything the proposal leaves open that changes what you would build. Decide the rest yourself, and mention it in your report.
3. Put the work on the task list, where the user can follow it: one task for the proposal with `create_task`, and a subtask (`parentId`) for each part that can be finished and checked by itself. Something small needs no subtasks.
4. Do it. Set each task to `in_progress` when you start on it, and complete it when it is done and checked.
5. Tell the user what is different now, how you checked it, and what is left.

If the proposal belongs to another project, say so and stop. It has to be carried out there.
