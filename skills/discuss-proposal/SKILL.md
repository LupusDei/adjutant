---
name: discuss-proposal
description: Review a proposal from Adjutant with the user before they accept it or turn it down. Use when the user says "discuss proposal", "review this proposal" or "what do you think about this proposal", or gives the id of a proposal to talk about rather than to carry out.
---

# Review a proposal with the user

`/discuss-proposal <id>`

1. Read it with `get_proposal`. Read what was said about it before with `list_proposal_comments` and `list_revisions`.
2. Hold it against the project: look at the code it talks about. Is the problem real? Is part of it already there?
3. Tell the user what you think. Start with what you would do: accept it, change it, or turn it down. Then say why, what is missing or wrong, how big the work is and what could go wrong. Ask what only they can decide.
4. Keep the gist with `comment_on_proposal`, so that it can be read next to the proposal later.
5. Once the user agrees to a change, make it with `revise_proposal`. Pass only what changes, and say in `changelog` what that is and why.

Accepting it or turning it down is up to the user, in Adjutant.

If the proposal belongs to another project, say so and stop. You can't see the code it is about.
