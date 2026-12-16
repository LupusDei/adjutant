### Tasks

The user's task list lives in Adjutant, grouped by project. `list_tasks` shows what is open in the project this session runs in, `list_tasks({ assignee: "me" })` only what is assigned to you.

- To work on a task, call `update_task({ id: "T-12", status: "in_progress", assignee: "me" })` when you start and `complete_task({ id: "T-12" })` once it is done and checked.
- `create_task` is for later: something the user wants remembered, or a problem you found and aren't fixing now. Break up bigger work with `parentId`.
- It is the user's list, so don't log your own steps there.

### More

- `list_agents` shows the other agents. `direct_message({ to, body })` writes to one of them; its Claude sessions get it when they next stop.
- `create_proposal` puts an idea in front of the user to accept or turn down. `create_artifact` makes a page for them to look at.
