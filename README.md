# agent-routing-kit

One set of agent roles, routed to the best-value model and effort in each AI coding harness.

> **Status: pre-release.** The design is in progress ([#5](https://github.com/David-SalasAI/agent-routing-kit/issues/5)). Nothing here is ready to install yet.

## The problem

AI coding harnesses can hand subtasks to subagents. Left alone, every subagent tends to run on the session's model: the most expensive one, even when the job is running a test suite or gathering sources. Each harness configures subagents differently, so a routing policy written for one does not carry over to the next.

## The approach

- **Roles.** A small set of roles, each with one job: `runner` (scripted commands), `researcher` (sources and reading), `implementer` (changes to a settled design), `reviewer` (fresh-context review) and `architect` (design-first work).
- **Tiers, not models.** Each role maps to a tier: light, mid, top, or *harness-chosen*. Each harness adapter maps tiers to its own model IDs in one data file, so a new model release means editing one line.
- **Harness-chosen is a normal setting.** Some harnesses route models automatically (for example GitHub Copilot's automatic model selection). An adapter can leave the model unpinned and let the harness decide.
- **The user always wins.** An explicit model or effort instruction in the prompt overrides every role and default.
- **Design-first work starts at the top.** Designing complex code or a high-end user interface starts on the most capable model; later enhancements and fixes fall back to a cheaper capable model.
- **Skills carry the method.** Portable skills teach the orchestrating session how to delegate, how to write briefs, how to check work with pass/fail gates, and how to review it with a fresh agent.
- **Safe installation.** One Node.js command generates each harness's native agent files and links the skills. It shows a plan by default, applies only when asked, and never deletes a file it did not generate.

## Harness support

| Harness | v0.1 | Notes |
|---|---|---|
| Claude Code | planned | Agent files with model and effort per role |
| OpenAI Codex | planned | Custom agents with model and reasoning effort per role |
| GitHub Copilot | planned | Custom agents; model left to Copilot by default |
| Antigravity | later | |
| Hermes Agent | later | |

Model families such as Kimi are not harnesses. They enter through the tier tables of harnesses that accept other providers.

## Credits

The method borrows ideas, not code, from:

- [agulhas-labs/claude-plugins](https://github.com/agulhas-labs/claude-plugins) (Apache-2.0): pass/fail gates on handoffs, a fresh-context reviewer, one job per agent, and context-budget checkpoints.
- [A Medium article by Altair AI Solutions](https://medium.com/@altairaisolutions/fable-5-2-prompts-for-most-dangerous-llm-in-history-that-will-f-cking-change-you-full-c1b40a15c285) on configuring Claude Fable 5.2 for multi-agent work: routing subagents to cheaper models and keeping judgement on the main session.

## License

[MIT](LICENSE)
