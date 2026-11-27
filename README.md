# agent-routing-kit

One set of agent roles, routed to the best-value model and effort in each AI coding harness.

> **Status: pre-release (v0.1 in development).** The generator, the three adapters and the command line are built and tested; the design is recorded in [docs/DESIGN.md](docs/DESIGN.md). The package is not published yet and the delegation skills are still to come, so run it from a clone.

## The problem

AI coding harnesses can hand subtasks to subagents. Left alone, every subagent tends to run on the session's model: the most expensive one, even when the job is running a test suite or gathering sources. Each harness configures subagents differently, so a routing policy written for one does not carry over to the next.

Routing happens at two levels:

- **Across harnesses.** Many developers use several harnesses on the same project, for example Claude Code, OpenAI Codex and GitHub Copilot (in its CLI and in VS Code), and switch between them to stay within each subscription's allocation or because one model family is better value for a class of work. The same roles, rules and skills should be there whichever harness opens the repository.
- **Within a harness.** Each subtask should go to the agent and tier with the best value and capability, which stretches the subscription's allocation.

## The approach

- **Roles.** A small set of roles, each with one job: `runner` (scripted commands), `researcher` (sources and reading), `implementer` (changes to a settled design), `reviewer` (fresh-context review) and `architect` (design-first work). The runner and reviewer must not edit files. Only Claude Code enforces this: their agent files withhold its file-editing tools (Write and Edit; they keep the shell). In Codex and Copilot the restriction is in their instructions only.
- **Tiers, not models.** Each role maps to a tier: light, mid, top, or *harness-chosen*. Each harness adapter maps tiers to its own model IDs in one data file, so a new model release means editing one line.
- **Harness-chosen is a normal setting.** Some harnesses route models automatically (for example GitHub Copilot's automatic model selection). An adapter can leave the model unpinned and let the harness decide.
- **The user always wins.** An explicit model or effort instruction in the prompt overrides every role and default.
- **Design-first work starts at the top.** Designing complex code or a high-end user interface starts on the most capable model; later enhancements and fixes fall back to a cheaper capable model.
- **Skills carry the method.** Portable skills teach the orchestrating session how to delegate, how to write briefs, how to check work with pass/fail gates, and how to review it with a fresh agent.
- **Safe installation.** One Node.js command generates each harness's native agent files and links the skills. It shows a plan by default, applies only when asked, never deletes a file it did not generate, and leaves alone a skill copy you have edited.

## Usage

Requires Node.js 22 or later. No runtime dependencies. Until the package is published, run it from a clone:

```
node bin/agent-routing-kit.js plan         # show what would change; changes nothing
node bin/agent-routing-kit.js apply        # generate the agent files and install the skills
node bin/agent-routing-kit.js uninstall    # show what would be removed; add --apply to remove it
```

Once published, the same commands run as `npx agent-routing-kit plan`.

| Option | Effect |
|---|---|
| `--harness claude,codex,copilot` | The harnesses to act on. Default at user scope: those whose home folder exists (`~/.claude`, `~/.codex`, `~/.copilot`, or the folder their `--<id>-home` flag or environment variable names); the others are reported as "skipped: not installed". Naming a harness installs it even when its folder is absent. Default at project scope: all three |
| `--scope user` or `--scope project` | Install for you (default), or into a repository so the roles travel with it (`--project <dir>`, default: the current folder) |
| `--skills auto`, `link` or `copy` | Link skills where that is sound (a junction on Windows, a symbolic link elsewhere), otherwise copy. `auto` links only from a stable source: a source inside `node_modules`, a package cache or the temporary folder is copied |
| `--force` | Also replace or remove skill copies you edited since they were installed. It acts only on the kit's own copy folders, including anything you added inside them; never on other files or folders |
| `--config <file>` | The override file. Default: `%APPDATA%/agent-routing-kit/config.json` on Windows, `~/.config/agent-routing-kit/config.json` on macOS and Linux |
| `--set <path=value>` | Override one setting for one run, for example `--set harnesses.claude.models.top=opus` |
| `--source <dir>` | Use your own `roles/` and `skills/` instead of the built-in ones |
| `--home <dir>` | Use another folder in place of your home folder, for trying the tool out safely |

A location flag or variable that is set but empty (`--home ''`, `--home=`, an empty `CODEX_HOME`) is an error, so a mistyped run never falls back to your real home folder.

### Choosing models

Roles name a tier; [tiers/defaults.json](tiers/defaults.json) maps each tier to a model per harness. To change the mapping without editing the package, write an override file:

```json
{
  "harnesses": {
    "claude": { "models": { "top": "opus" } },
    "copilot": { "models": { "top": "<a model name from the Copilot model picker>" } }
  },
  "roles": { "implementer": { "tier": "top" } }
}
```

Precedence: built-in defaults, then the override file, then `--set`. Whatever is generated, an explicit model or effort instruction in your prompt wins at run time.

### What it will and will not touch

Every generated file carries a marker naming its own role. The kit regenerates and removes only files with that marker; a hand-written agent, a copy you saved under another name, and a skills folder it did not install are reported and left alone.

Agent files are regenerated: edit the role source or the overrides, not the generated file. Skill copies are different: each records the SHA-256 of every file it installed, and a copy that no longer matches (a file added, changed or removed) is reported as "modified since installed; left alone" and is neither updated nor removed until you pass `--force`. Line endings do not count as an edit: a text file Git converted to CRLF still matches. A copy is replaced through a staging folder beside the skills folder (`.agent-routing-kit-staging`): if the replacement fails, for example because a file in the old copy is open, the old copy stays in place, and the kit's own leftovers in the staging folder are removed by the next run (anything else there, and an edited replaced copy, is kept and reported). The kit needs write access to the folder that holds the skills folder, where it keeps the staging folder, and it lets only one apply or uninstall use that folder at a time, through a lock file there. The kit never deletes a lock it does not hold: while one is there, apply and uninstall stop before changing anything and say where the lock is, which process and machine took it and when, and, on the same machine, whether that process is still running. A plan lists the lock with the same details. If a run ended abruptly and left its lock, delete the file and run again. On a shared or network folder the lock is best effort. See [the safety rules](docs/DESIGN.md#7-safety-rules-invariants) and [linking and copying](docs/DESIGN.md#8-skills-link-or-copy).

## Harness support

| Harness | v0.1 | Notes |
|---|---|---|
| Claude Code | built | Agent files with model and effort per role; user and project scope |
| OpenAI Codex | built | Custom agents with model and reasoning effort per role; user and project scope |
| GitHub Copilot | built | Custom agents for the Copilot CLI and Copilot in VS Code; model left to Copilot by default; project scope not yet confirmed by a real run in VS Code |
| Antigravity | later | |
| Hermes Agent | later | |

Model families such as Kimi are not harnesses. They enter through the tier tables of harnesses that accept other providers.

## Credits

The method borrows ideas, not code, from:

- [agulhas-labs/claude-plugins](https://github.com/agulhas-labs/claude-plugins) (Apache-2.0): pass/fail gates on handoffs, a fresh-context reviewer, one job per agent, and context-budget checkpoints.
- [A Medium article by Altair AI Solutions](https://medium.com/@altairaisolutions/fable-5-2-prompts-for-most-dangerous-llm-in-history-that-will-f-cking-change-you-full-c1b40a15c285) on configuring Claude Fable 5.2 for multi-agent work: routing subagents to cheaper models and keeping judgement on the main session.

## License

[MIT](LICENSE)
