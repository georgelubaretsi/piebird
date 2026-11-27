# piebird-sessions/find: what the agents did in its demo

`bun tools/demo/record.ts piebird-sessions/find` writes this page with each recording, from the demo's session journals. omp and Claude Code run on Claude Haiku 5.5, Codex on gpt-6.1-sol. Each prompt the demo sends, with the tool calls the agent made for it and the intent it gave each one (Codex gives none: its call's arguments stand in).

A failed call, or calls the task didn't need, mean the agent stumbled on something the plugin should have told it: fix the skill, rule, tool description or error text, then record again. Fewer calls and no failures is the goal.

| Agent | Prompt | Seconds | Tool calls | Failed |
| --- | --- | --- | --- | --- |
| omp | In which earlier session did I settle how coupons work with shipping? Quote me, with the line. | 7 | 2 | 0 |

## omp: In which earlier session did I settle how coupons work with shipping? Quote me, with the line.

1. `session_read`: Searching past sessions for coupon and shipping decision
2. `session_read`: Searching past sessions for shipping and coupon decision
