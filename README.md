# agent-harness-kit

One set of agent roles, routed to the best-value model and effort in each AI coding harness.

> **Status: v0.2.0 in development.** The generator, global instruction pointer sync, read-only `doctor` audit, and adapters for five harnesses (Claude Code, OpenAI Codex, GitHub Copilot, Google Antigravity and Hermes Agent) are built and tested on Windows, macOS and Linux; the design is recorded in [docs/DESIGN.md](docs/DESIGN.md). Four portable skills (`agent-delegation`, `engineering-handoffs`, `research-and-documents`, `youtube-transcript`) are included. Run it from a clone.

## The problem

AI coding harnesses can hand subtasks to subagents. Left alone, every subagent tends to run on the session's model: the most expensive one, even when the job is running a test suite or gathering sources. Each harness configures subagents differently, so a routing policy written for one does not carry over to the next.

Routing happens at two levels:

- **Across harnesses.** Many developers use several harnesses on the same project, for example Claude Code, OpenAI Codex and GitHub Copilot (in its CLI and in VS Code), and switch between them to stay within each subscription's allocation or because one model family is better value for a class of work. The same roles, rules and skills should be there whichever harness opens the repository.
- **Within a harness.** Each subtask should go to the agent and tier with the best value and capability, which stretches the subscription's allocation.

### Subscription and metered harnesses

What "best value" means depends on how a harness pays for its models, so the kit treats that as a property of each harness, and of each route inside one:

| | Subscription | Metered |
|---|---|---|
| Pays with | A plan's allocation, usually in rolling windows (for example five-hourly and weekly), sometimes with separate pools per model family | Every token, at the provider's price, through an API key or a router such as OpenRouter |
| Examples | Claude Code and Codex on a subscription; GitHub Copilot on a subscription whose monthly AI credits are priced per token; Google Antigravity within its quota | Hermes Agent on OpenRouter or an API key; custom harnesses built directly on a model API; any harness configured with an API key |
| Routing goal | The most completed work before the allocation runs out. Cheaper tiers stretch it; switching harness draws on another allocation | The lowest cost per completed task. Every top-tier call is billed, so cap the top tier deliberately and prefer provider-side routing and prompt caching |
| What a wrong route costs | Allocation, so the work stops sooner | Money, immediately |

Many harnesses are mixed. Hermes Agent can also sign in to some subscriptions (for example ChatGPT/Codex or GitHub Copilot) alongside metered providers, and Antigravity can spend paid credits once its quota is used. The billing mode therefore belongs to each route, not just to the harness. When you set the tiers of a metered route, choose the top model for what it costs per call, not only for what it can do.

If you build your own harness on a model API, it is metered. Give it an adapter that maps tiers to the models you pay for (see [the adapter interface](docs/DESIGN.md#5-adapter-interface)).

## The approach

- **Roles.** A small set of roles, each with one job: `runner` (scripted commands), `researcher` (sources and reading), `implementer` (changes to a settled design), `reviewer` (fresh-context review) and `architect` (design-first work). The runner and reviewer must not edit files. Claude Code and Antigravity enforce this: their agent files withhold the file-editing tools (Claude Code: Write and Edit; Antigravity: `edit_file` and `write_file`; both keep the shell). In Codex, Copilot and Hermes Agent the restriction is in the role's instructions only.
- **Tiers, not models.** Each role maps to a tier: light, mid, top, or *harness-chosen*. Each harness adapter maps tiers to its own model IDs in one data file, so a new model release means editing one line.
- **Harness-chosen is a normal setting.** Some harnesses route models automatically (for example GitHub Copilot's automatic model selection, an opt-in there). An adapter can leave the model unpinned and let the harness decide.
- **The user always wins.** An explicit model or effort instruction in the prompt overrides every role and default.
- **Design-first work starts at the top.** Designing complex code or a high-end user interface starts on the most capable model; later enhancements and fixes fall back to a cheaper capable model.
- **Skills carry the method.** Portable skills teach the orchestrating session how to delegate, how to write briefs, how to check work with pass/fail gates, and how to review it with a fresh agent.
- **Safe installation.** One Node.js command generates each harness's native agent files and links the skills. It shows a plan by default, applies only when asked, never deletes a file it did not generate, and leaves alone a skill copy you have edited.

## Install with your AI harness

Paste this line into any AI coding harness that can run shell commands, and answer its questions:

```
Read and follow SETUP-PROMPT.md from <repository URL or local clone path>
```

[SETUP-PROMPT.md](SETUP-PROMPT.md) makes the agent check Node.js, get the kit, offer a trial in a scratch folder, detect your harnesses, ask about models, show a plan and apply it only after your yes. It drives the same command line described under Usage and writes nothing itself. While the repository is private, the agent needs access to it, so a local clone is the reliable route: clone it, then give the agent the path to the clone.

## Usage

Requires Node.js 22 or later. No runtime dependencies. Until the package is published, run it from a clone:

```
node bin/agent-harness-kit.js plan         # show what would change; changes nothing
node bin/agent-harness-kit.js apply        # generate the agent files, install skills, and sync global pointers
node bin/agent-harness-kit.js doctor       # read-only audit of pointers, token budgets, Antigravity cap, and repo loops
node bin/agent-harness-kit.js uninstall    # show what would be removed; add --apply to remove it
```

Once published, the same commands run as `npx agent-harness-kit plan`.

| Option | Effect |
|---|---|
| `--harness claude,codex,copilot,antigravity,hermes` | The harnesses to act on. Default at user scope: those whose home folder exists (`~/.claude`, `~/.codex`, `~/.copilot`, `~/.gemini/antigravity` or `~/.gemini/config`, Hermes' home, or the folder their `--<id>-home` flag or environment variable names); the others are reported as "skipped: not installed". Naming a harness installs it even when its folder is absent. Default at project scope: all except Hermes Agent, which supports user scope only (naming it there is an error) |
| `--scope user` or `--scope project` | Install for you (default), or into a repository so the roles travel with it (`--project <dir>`, default: the current folder) |
| `--skills auto`, `link` or `copy` | Link skills where that is sound (a junction on Windows, a symbolic link elsewhere), otherwise copy. `auto` links only from a stable source: a source inside `node_modules`, a package cache or the temporary folder is copied. Antigravity always gets copies, because it skips linked skills |
| `--force` | Also replace or remove skill copies you edited since they were installed. It acts only on the kit's own copy folders, including anything you added inside them; never on other files or folders |
| `--config <file>` | The override file. Default: `%APPDATA%/agent-harness-kit/config.json` on Windows, `~/.config/agent-harness-kit/config.json` on macOS and Linux |
| `--set <path=value>` | Override one setting for one run, for example `--set harnesses.claude.models.top=opus` |
| `--source <dir>` | Use your own `roles/`, `skills/`, and optional `global/AGENTS.md` instead of the built-in ones |
| `--instructions <file>` | Global instructions file to `@`-import (Claude Code) or symlink (Codex, Copilot, Antigravity) at user scope; defaults to `<source>/global/AGENTS.md` when present |
| `--replace-copies` | Back up existing non-kit regular global instruction files (`.bak-<timestamp>`) and replace them with pointers |
| `--repo-roots <dirs>` | Workspace root folders for `doctor` to audit `AGENTS.md`/`CLAUDE.md` loops, line budgets, and stale `.workflow` copies |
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

Copilot pins a model per role by default: `gpt-6-luna` (light), `gpt-6.1-terra` (mid) and `claude-opus-5.5` (top); the reviewer has no `model` line and inherits. To prefer Copilot's automatic selection (Auto, and Copilot Fusion where offered), set every Copilot tier to `null` so no agent file pins a model:

```json
{
  "harnesses": {
    "copilot": { "models": { "light": null, "mid": null, "top": null, "session": null } }
  }
}
```

Under Auto the Copilot CLI ignores pins anyway: subagents use the resolved session model.

Precedence: built-in defaults, then the override file, then `--set`. Whatever is generated, an explicit model or effort instruction in your prompt wins at run time.

### What it will and will not touch

Every generated file carries a marker naming its own role. The kit regenerates and removes only files with that marker; a hand-written agent, a copy you saved under another name, and a skills folder it did not install are reported and left alone.

Agent files are regenerated: edit the role source or the overrides, not the generated file. Skill copies are different: each records the SHA-256 of every file it installed, and a copy that no longer matches (a file added, changed or removed) is reported as "modified since installed; left alone" and is neither updated nor removed until you pass `--force`. Line endings do not count as an edit: a text file Git converted to CRLF still matches. A copy is replaced through a staging folder beside the skills folder (`.agent-harness-kit-staging`): if the replacement fails, for example because a file in the old copy is open, the old copy stays in place, and the kit's own leftovers in the staging folder are removed by the next run (anything else there, and an edited replaced copy, is kept and reported). The kit needs write access to the folder that holds the skills folder, where it keeps the staging folder, and it lets only one apply or uninstall use that folder at a time, through a lock file there. The kit never deletes a lock it does not hold: while one is there, apply and uninstall stop before changing anything and say where the lock is, which process and machine took it and when, and, on the same machine, whether that process is still running. A plan lists the lock with the same details. If a run ended abruptly and left its lock, delete the file and run again. On a shared or network folder the lock is best effort. See [the safety rules](docs/DESIGN.md#7-safety-rules-invariants) and [linking and copying](docs/DESIGN.md#8-skills-link-or-copy).

## Skills

The kit installs four portable skills, each a folder under [skills/](skills/) with a `SKILL.md`:

| Skill | For |
|---|---|
| `agent-delegation` | Choosing the role, tier, model and effort for each subtask: precedence, the role table, design-first work, writing briefs, reviews, context-budget checkpoints, and harness and billing notes |
| `engineering-handoffs` | Handing code work to an agent: pass/fail gates, negative gates and mutation checks, slow checks, review before merge, and shared-machine hygiene |
| `research-and-documents` | Splitting research and writing, writing a research brief, using results critically, and checking documents and presentations |
| `youtube-transcript` | Extracting verbatim YouTube transcripts cleanly across harnesses with `youtube_transcript_api` or `yt-dlp` without polluting Git repos |

Each harness reads them from its own place: Claude Code from `~/.claude/skills`; Codex, GitHub Copilot and Hermes Agent from the shared `~/.agents/skills` (Hermes through `skills.external_dirs`); Antigravity from copies inside the kit's plugin. At project scope the folders are `.claude/skills`, `.agents/skills` and the plugin's `skills/` (see [the locations table](docs/DESIGN.md#6-scope-and-locations)). Add or replace skills with `--source`.

## Harness support

| Harness | v0.2 | Billing | Notes |
|---|---|---|---|
| Claude Code | built | Subscription, or metered with an API key | Agent files with model and effort per role; user and project scope |
| OpenAI Codex | built | Subscription, or metered with an API key | Custom agents with model and reasoning effort per role; user and project scope |
| GitHub Copilot | built | Subscription: monthly AI credits, priced per token (since June 2026) | Custom agents with a pinned model per role; Auto/Fusion opt-in (set every Copilot tier to `null`, below). For the Copilot CLI and Copilot in VS Code; project scope not yet confirmed by a real run in VS Code |
| Google Antigravity | built: one plugin (plugin loading verified in the desktop app and the VS Code extension, 27 November 2026) | Subscription quota, separate for Gemini and for Claude and GPT models; optional paid credits beyond it | One plugin the kit owns, `~/.gemini/config/plugins/agent-harness-kit/` (user) or `.agents/plugins/agent-harness-kit/` (project), holding `plugin.json`, the subagents and copies of the skills. Each subagent has an explicit tool list derived from its role (enforced: the reviewer cannot edit), model `flash`, `pro` or `inherit`, no effort. You can turn the plugin off on Antigravity's Customizations page |
| Hermes Agent | built: skills and routing config to merge | Mixed, per route: metered by default (OpenRouter), or a subscription sign-in where the provider supports one | Hermes has no file-defined agents. The kit writes one file, `routing.agent-harness-kit.yaml`, in the Hermes home for you to merge into `config.yaml`: the shared skills folder and one delegation route per role. It never edits `config.yaml` and installs nothing into Hermes. User scope only |

### Antigravity and Hermes Agent notes

- **Antigravity** gets everything as one plugin, because a live run on 27 November 2026 (desktop app 2.35.2 and its VS Code extension) showed that plugins load everywhere, inside and outside a project, while the shared `~/.agents/skills` is read only in a project and its links are skipped. The skills in the plugin are therefore always copies, even with `--skills link`, and the kit writes nothing to `~/.gemini/config/agents` or `~/.gemini/config/skills`. Files you add inside the plugin folder are reported and left alone, and uninstall keeps the folder while they are there; a `plugin.json` the kit did not generate means the folder is another plugin, which the kit never touches. The project-scope location follows Antigravity's built-in documentation and has not yet been confirmed by a live run.
- **Antigravity duplicates (known limitation).** In a project, Antigravity also reads `~/.agents/skills` and the project's `.agents/skills`. Where those hold real copies of the kit's skills (`--skills copy`, or a project-scope install for Codex and Copilot), Antigravity may list each skill twice. Links there, the default at user scope, do not cause this, because Antigravity skips them.
- **Antigravity budget.** Antigravity loads at most 20,000 tokens of customization and drops skills that exceed it, so keep skill descriptions short. Add `antigravity-tools: read_file, run_command` (native names) to a role to override its derived tool list.
- **Hermes Agent** routes per task through the official `advanced-delegation` plugin, which you install yourself (`hermes plugins install advanced-delegation`, Hermes 0.22.5 or newer). The generated file also carries a commented single-model fallback for use without the plugin. The default models are OpenRouter slugs: check them against your own OpenRouter model list, and in the tier table write `provider::model` (for example `openai-codex::gpt-6.2-sol`) to use another provider. The `session` tier writes no route, so the child inherits the session's model. On OpenRouter every route is metered: the default top tier (a frontier model) is billed per call at API prices, so lower it in your override file if cost matters more than capability for design-first work. OpenRouter's automatic router (`openrouter/auto`) is a possible harness-chosen setting, but it is untested and never a default.

Model families such as Kimi are not harnesses. They enter through the tier tables of harnesses that accept other providers.

## Credits

The method borrows ideas, not code, from:

- [agulhas-labs/claude-plugins](https://github.com/agulhas-labs/claude-plugins) (Apache-2.0): pass/fail gates on handoffs, a fresh-context reviewer, one job per agent, and context-budget checkpoints.
- [A Medium article by Altair AI Solutions](https://medium.com/@altairaisolutions/fable-5-2-prompts-for-most-dangerous-llm-in-history-that-will-f-cking-change-you-full-c1b40a15c285) on configuring Claude Fable 5.2 for multi-agent work: routing subagents to cheaper models and keeping judgement on the main session.

## License

[MIT](LICENSE)
