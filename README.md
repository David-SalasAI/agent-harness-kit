# agent-harness-kit

Share agent roles and skills across **[T3 Code](docs/T3-SETUP.md)**, Claude Code, OpenAI Codex, GitHub Copilot, Google Antigravity, Hermes Agent and Freehand.

> **Using T3 Code?** Install the kit in the provider profiles that run your threads. [Set up Claude Code and Codex for two-way review](docs/T3-SETUP.md#choose-a-default-reviewer) on one machine or across linked environments. If native isolation is the only missing control, see the optional [local review inbox](docs/T3-SETUP.md#review-inbox).

The kit includes six installation adapters, selectable packs, skill inheritance (`source.json`), global instruction pointers and a read-only `doctor` audit. See [the delivery guide](docs/DELIVERY-GUIDE.md), [optional workflow skills](docs/WORKFLOW-SKILLS.md) and [the design](docs/DESIGN.md).

## Why this exists: getting past the "Prompt #3 Wall"

Most builders hit the same wall with AI coding tools: **Prompt #1** builds a shiny demo, **Prompt #2** polishes the look, and **Prompt #3** breaks saving, permissions, or existing screens — trapping you in fix-it loops that burn your allowance.

`agent-harness-kit` solves both sides of that problem from one zero-dependency Node.js CLI:

```mermaid
flowchart LR
  A["1. Frame the Outcome\n(B+ for new apps · A+ for backlogs)"] --> B["2. Route to the Right Model\n(Cheap helpers · Top for design)"]
  B --> C["3. Independent Inspection\n(Fresh reviewer tries to break it)"]
```

- **Across harnesses.** Keep one set of roles and skills when switching between a standalone provider and T3 Code. Choose a reviewer from a different lab than the author.
- **Within a harness.** Send each subtask to the role and tier with the best value and capability, stretching your subscription or lowering metered API spend.
- **Pick only what you want.** Keep the four defaults, add a pack or select one task at a time. See [workflow skills](docs/WORKFLOW-SKILLS.md) for examples.

### Choose what you install

| Pack | Included | Best for |
|---|---|---|
| `routing` *(default)* | 5 subagent roles (`runner`, `researcher`, `implementer`, `reviewer`, `architect`) + `adversarial-review`, `agent-delegation`, `engineering-handoffs`, `research-and-documents` | Stretching quotas and preventing reviewers from editing code |
| `delivery` *(default)* | `delivery-brief` skill (`route.mjs`, `routing.md`, `guidance.json`) + examples & plain-English guide | Turning ideas into **`B+`** briefs (new projects), **`A+`** bundles (active backlogs), or **`C`/`C+`** risk checklists |
| `memory` *(default)* | `cross-harness-memory` skill | Sharing 3-layer Markdown memory (`.agents/memory`, `.local/memory`, personal) and `HANDOFF.md` switches across harnesses |
| `utilities` *(default)* | `youtube-transcript` skill | Extracting verbatim YouTube transcripts cleanly |
| `quality` *(optional)* | Six skills for investigation, correction, verification, reflection and evaluation | Improving a repeated workflow and testing it before automation |
| `business` *(optional)* | Six skills for partnership, support, customer records, sales, budgeting and invoices | Preparing a decision with evidence and exceptions for a human owner |

Use `--include-skill support-triage` to add one skill to the defaults. An explicit `--packs` list replaces the selection. Use `--packs routing,delivery,memory,utilities,quality` to keep the four defaults and add `quality`. Preview the full plan before applying because omitted managed items and roles can be removed. **Both `--packs all` and custom sources with `"inherit": "all"` pick up the new packs** unless excluded.

New to software engineering? Start with **[Building Past Prompt #2 (docs/DELIVERY-GUIDE.md)](docs/DELIVERY-GUIDE.md)** — diagrams, anecdotes, and a plain-English glossary included.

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

- **Roles.** A small set of roles, each with one job: `runner` (scripted commands), `researcher` (sources and reading), `implementer` (changes to a settled design), `reviewer` (fresh-context review) and `architect` (design-first work). The runner and reviewer must not edit files. Claude Code and Antigravity enforce this: their agent files withhold the file-editing tools (Claude Code: Write and Edit; Antigravity: `edit_file` and `write_file`; both keep the shell). In Codex, Copilot, Hermes Agent and Freehand the restriction is in the role's instructions only.
- **Tiers, not models.** Each role maps to a tier: light, mid, top, or *harness-chosen*. Each harness adapter maps tiers to its own model IDs in one data file, so a new model release means editing one line.
- **Harness-chosen is a normal setting.** Some harnesses route models automatically (for example GitHub Copilot's automatic model selection, an opt-in there). An adapter can leave the model unpinned and let the harness decide.
- **The user always wins.** An explicit model or effort instruction in the prompt overrides every role and default.
- **Design-first work starts at the top.** Designing complex code or a high-end user interface starts on the most capable model; later enhancements and fixes fall back to a cheaper capable model.
- **Skills carry the method.** Portable skills teach the orchestrating session how to delegate, how to write briefs, how to check work with pass/fail gates, and how to review it with a fresh agent.
- **Safe installation.** One Node.js command generates each harness's native agent files and links the skills. It shows a plan by default, applies only when asked, never deletes a file it did not generate, and leaves alone a skill copy you have edited.

## Install with your AI harness

For T3 Code, [choose the provider profiles](docs/T3-SETUP.md) on the machine running the thread. Use `--harness codex,claude` for both providers. There is no separate `--harness t3` target.

Paste this line into any AI coding harness that can run shell commands, and answer its questions:

```
Read and follow SETUP-PROMPT.md from https://github.com/David-SalasAI/agent-harness-kit (or a local clone path)
```

[SETUP-PROMPT.md](SETUP-PROMPT.md) makes the agent check Node.js, get the kit, offer a trial in a scratch folder, detect your harnesses, ask about models, show a plan and apply it only after your yes. It drives the same command line described under Usage and writes nothing itself.

Bootstrapping a new GitHub repository and Projects v2 board? Copy [docs/PROJECT-BOOTSTRAP-PROMPT.md](docs/PROJECT-BOOTSTRAP-PROMPT.md).

## Usage

Requires Node.js 22 or later. No runtime dependencies. Until the package is published, run it from a clone:

```
node bin/agent-harness-kit.js plan         # show what would change; changes nothing
node bin/agent-harness-kit.js apply        # generate the agent files, install skills, and sync global pointers
node bin/agent-harness-kit.js doctor       # read-only audit of pointers, token budgets, Antigravity cap, and repo loops
node bin/agent-harness-kit.js uninstall    # show what would be removed; add --apply to remove it
```

Once published to npm as `harness-kit`, the same commands run as `npx harness-kit plan` (or run directly from GitHub today via `npx github:David-SalasAI/agent-harness-kit plan`).

| Option | Effect |
|---|---|
| `--harness claude,codex,copilot,antigravity,hermes,freehand` | The harnesses to act on. Default at user scope: those whose home folder exists (`~/.claude`, `~/.codex`, `~/.copilot`, `~/.gemini/antigravity` or `~/.gemini/config`, Hermes' home, `~/.freehand`, or the folder their `--<id>-home` flag or environment variable names); the others are reported as "skipped: not installed". Naming a harness installs it even when its folder is absent. Default at project scope: all except Hermes Agent, which supports user scope only (naming it there is an error) |
| `--scope user` or `--scope project` | Install for you (default), or into a repository so the roles travel with it (`--project <dir>`, default: the current folder). A default project run now also writes `.freehand/commands/` |
| `--skills auto`, `link` or `copy` | Link skills where that is sound (a junction on Windows, a symbolic link elsewhere), otherwise copy. `auto` links only from a stable source: a source inside `node_modules`, a package cache or the temporary folder is copied. Antigravity always gets copies, because it skips linked skills |
| `--packs <ids\|all>` | Comma-separated built-in packs (`routing`, `delivery`, `memory`, `utilities`, `quality`, `business`) or `all`. Omit for the four defaults in `catalog.json`. |
| `--no-roles` | Do not install generated subagent role files (useful if you only want skills such as `delivery-brief`) |
| `--include-skill <name>` | Add a skill on top of selected packs (repeatable or comma-separated) |
| `--exclude-skill <name>` | Omit a skill from selected packs (repeatable or comma-separated) |
| `--delivery-method <mode>` | Default delivery brief mode: `adaptive` *(recommended: `B+` new, `A+` active)*, `A+`, `B+`, `C`, or `C+` |
| `--force` | Also replace or remove skill copies you edited since they were installed. It acts only on the kit's own copy folders, including anything you added inside them; never on other files or folders |
| `--config <file>` | The override file. Default: `%APPDATA%/agent-harness-kit/config.json` on Windows, `~/.config/agent-harness-kit/config.json` on macOS and Linux |
| `--set <path=value>` | Override one setting for one run, for example `--set harnesses.claude.models.top=sonnet` |
| `--source <dir>` | Use your own `roles/`, `skills/`, and optional `global/AGENTS.md` instead of the built-in ones. Hooks in its `hooks/freehand/` are registered in Freehand (see the Freehand notes below) |
| `--instructions <file>` | Global instructions file to `@`-import (Claude Code) or symlink (Codex, Copilot, Antigravity, Freehand) at user scope; defaults to `<source>/global/AGENTS.md` when present |
| `--memory <file>` | Personal Markdown memory index for read-only `doctor` audits; defaults to `<source>/memory/MEMORY.md` when present |
| `--replace-copies` | Back up existing non-kit regular global instruction files (`.bak-<timestamp>`) and replace them with pointers |
| `--repo-roots <dirs>` | Workspace root folders for `doctor` to audit `AGENTS.md`/`CLAUDE.md` loops, line budgets, stale `.workflow` copies, repo memory stores, and Claude auto-memory hygiene |
| `--home <dir>` | Use another folder in place of your home folder, for trying the tool out safely |

A location flag or variable that is set but empty (`--home ''`, `--home=`, an empty `CODEX_HOME` or `FREEHAND_HOME`) is an error, so a mistyped run never falls back to your real home folder.

### Choosing models

Roles name a tier; [tiers/defaults.json](tiers/defaults.json) maps each tier to a model per harness. To change the mapping without editing the package, write an override file:

```json
{
  "harnesses": {
    "claude": { "models": { "top": "sonnet" } },
    "copilot": { "models": { "top": "<a model name from the Copilot model picker>" } }
  },
  "roles": { "implementer": { "tier": "top" } }
}
```

Copilot pins a model per role by default: `gpt-6-luna` (light), `gpt-6.2-sol` (mid) and `claude-opus-5.6` (top); the reviewer has no `model` line and inherits. To prefer Copilot's automatic selection (Auto, and Copilot Fusion where offered), set every Copilot tier to `null` so no agent file pins a model:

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

The four default packs contain the seven skills below. The [twelve optional workflow skills](docs/WORKFLOW-SKILLS.md) use the same [catalog](catalog.json) and [skill folder](skills/) format.

| Skill | Pack | For |
|---|---|---|
| `adversarial-review` | `routing` | Independent review of every deliverable. Select effort by impact and control access separately. |
| `agent-delegation` | `routing` | Choosing the role, tier, model and effort for each subtask: precedence, the role table, design-first work, writing briefs, reviews, context-budget checkpoints, and harness and billing notes |
| `engineering-handoffs` | `routing` | Handing code work to an agent: pass/fail gates, negative gates and mutation checks, slow checks, review before merge, and shared-machine hygiene |
| `research-and-documents` | `routing` | Splitting research and writing, writing a research brief, using results critically, and checking documents and presentations |
| `delivery-brief` | `delivery` | Framing approved work (`B+` Outcome Brief + Guardrail for new projects, `A+` Bundled Issues for active backlogs, `C`/`C+` risk checklists, automatic Safe Split fallback) with offline `route.mjs` receipts |
| `cross-harness-memory` | `memory` | Sharing 3-layer Markdown memory (`.agents/memory`, `.local/memory`, optional personal `memory/`) and mid-task `HANDOFF.md` switches across harnesses without MCP memory servers |
| `youtube-transcript` | `utilities` | Extracting verbatim YouTube transcripts cleanly across harnesses with `youtube_transcript_api` or `yt-dlp` without polluting Git repos |

Each harness reads them from its own place: Claude Code from `~/.claude/skills`; Codex, GitHub Copilot, Hermes Agent and Freehand from the shared `~/.agents/skills` (Hermes through `skills.external_dirs`; Freehand from `<its home>/skills` when its home is not `~/.freehand`); Antigravity from copies inside the kit's plugin. At project scope the folders are `.claude/skills`, `.agents/skills` and the plugin's `skills/` (see [the locations table](docs/DESIGN.md#6-scope-and-locations)). Use `--packs` / `--include-skill` / `--exclude-skill` to pick built-in items, or `--source` with an optional `source.json` to inherit selected bundled skills alongside your private ones (see [docs/SKILL-INHERITANCE.md](docs/SKILL-INHERITANCE.md)).

## T3 Code

[Set up Codex → Claude and Claude → Codex](docs/T3-SETUP.md). Set `roles.reviewer.harness=paired` to generate both directions in one pass. The parent uses [intent and impact](skills/adversarial-review/SKILL.md) to choose medium, high or the highest approved effort. The guide covers provider accounts, directional machine links, reciprocal reviewer defaults and two short dispatch tests.

Use the routing pack in the provider profile that runs the thread. In T3 the parent uses [T3 Code's orchestration tools](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/subagents.md) for cross-provider work and fresh reviews. Eligible same-provider work can stay native. For example, with `roles.reviewer.harness=paired` a Claude-authored change goes directly to the approved Codex reviewer. Outside T3 the configured cross-lab reviewer still uses its CLI.

Refresh copied skills and regenerate existing cross-lab roles when upgrading. Check custom overrides of `agent-delegation`. Only a running T3 thread can establish tool access, provider availability and actual execution. If isolation alone blocks an independent Claude review, keep it pending until the [separately authorized standalone procedure](docs/T3-SETUP.md#standalone-isolated-review) returns adequate evidence. Only an independently configured [review inbox operator](docs/T3-SETUP.md#review-inbox) can process standing approvals. Normal installation leaves it off. See [routing and verification](docs/DESIGN.md#t3-code-orchestration).

On Windows, [register or upgrade the private review task](docs/T3-SETUP.md#windowless-review-task-on-windows) to poll every minute without opening a console. Scheduling `node.exe` directly can interrupt typing even when the task is hidden.

## Harness support

| Harness | Status | Billing | Notes |
|---|---|---|---|
| [T3 Code](docs/T3-SETUP.md) | Supported through provider profiles and T3 orchestration | Depends on the selected provider account | Two-way Claude Code and Codex routing is configured through the kit. Live T3 handoffs and [Antigravity plugin discovery](docs/T3-SETUP.md#antigravity-in-t3-code) remain unverified. |
| Claude Code | built | Subscription, or metered with an API key | Agent files with model and effort per role; user and project scope |
| OpenAI Codex | built | Subscription, or metered with an API key | Custom agents with model and reasoning effort per role; user and project scope |
| GitHub Copilot | built | Subscription: monthly AI credits, priced per token (since June 2026) | Custom agents with a pinned model per role; Auto/Fusion opt-in (set every Copilot tier to `null`, below). For the Copilot CLI and Copilot in VS Code; project scope not yet confirmed by a real run in VS Code |
| Google Antigravity | built: one plugin (plugin loading verified in the desktop app and the VS Code extension, 27 November 2026) | Subscription quota, separate for Gemini and for Claude and GPT models; optional paid credits beyond it | One plugin the kit owns, `~/.gemini/config/plugins/agent-harness-kit/` (user) or `.agents/plugins/agent-harness-kit/` (project), holding `plugin.json`, the subagents and copies of the skills. Each subagent has an explicit tool list derived from its role (enforced: the reviewer cannot edit), model `flash`, `pro` or `inherit`, no effort. You can turn the plugin off on Antigravity's Customizations page |
| Hermes Agent | built: skills and routing config to merge | Mixed, per route: metered by default (OpenRouter), or a subscription sign-in where the provider supports one | Hermes has no file-defined agents. The kit writes one file, `routing.agent-harness-kit.yaml`, in the Hermes home for you to merge into `config.yaml`: the shared skills folder and one delegation route per role. It never edits `config.yaml` and installs nothing into Hermes. User scope only |
| Freehand | built (from the v0.2.2 source, 30 December 2026; not yet confirmed by a live run) | Subscription sign-in, or metered with an API key | One slash command per role with its model and effort, the shared skills and the global `AGENTS.md`; user and project scope. A role runs as its own `freehand -p` process. Hooks from your own source are registered in `config.json`, with a backup |

### Antigravity and Hermes Agent notes

- **Antigravity** gets everything as one plugin, because a live run on 27 November 2026 (desktop app 2.35.2 and its VS Code extension) showed that plugins load everywhere, inside and outside a project, while the shared `~/.agents/skills` is read only in a project and its links are skipped. The skills in the plugin are therefore always copies, even with `--skills link`, and the kit writes nothing to `~/.gemini/config/agents` or `~/.gemini/config/skills`. Files you add inside the plugin folder are reported and left alone, and uninstall keeps the folder while they are there; a `plugin.json` the kit did not generate means the folder is another plugin, which the kit never touches. The project-scope location follows Antigravity's built-in documentation and has not yet been confirmed by a live run.
- **Antigravity duplicates (known limitation).** In a project, Antigravity also reads `~/.agents/skills` and the project's `.agents/skills`. Where those hold real copies of the kit's skills (`--skills copy`, or a project-scope install for Codex and Copilot), Antigravity may list each skill twice. Links there, the default at user scope, do not cause this, because Antigravity skips them.
- **Antigravity budget.** Antigravity loads at most 20,000 tokens of customization and drops skills that exceed it, so keep skill descriptions short. Add `antigravity-tools: read_file, run_command` (native names) to a role to override its derived tool list.
- **Hermes Agent** routes per task through the official `advanced-delegation` plugin, which you install yourself (`hermes plugins install advanced-delegation`, Hermes 0.22.5 or newer). The generated file also carries a commented single-model fallback for use without the plugin. The default models are OpenRouter slugs: check them against your own OpenRouter model list, and in the tier table write `provider::model` (for example `openai-codex::gpt-6.2-sol`) to use another provider. The `session` tier writes no route, so the child inherits the session's model. On OpenRouter every route is metered: the default top tier (a frontier model) is billed per call at API prices, so lower it in your override file if cost matters more than capability for design-first work. OpenRouter's automatic router (`openrouter/auto`) is a possible harness-chosen setting, but it is untested and never a default.

### Freehand notes

- **Roles are commands.** [Freehand](https://github.com/microsoft/freehand) has no subagent tool. Each role is a slash command in `~/.freehand/commands/`, and a role runs as its own process: `freehand --model <model> --effort <effort> --json -p "/reviewer <brief>"`. The model and effort are in the command file's front matter for you to pass on; Freehand itself ignores them there. Read the `status` of the last `--json` event, because a turn the model declined still exits 0.
- **Hooks are optional.** If your `--source` has a `hooks/freehand/` folder with files named after Freehand's events (for example `pre_bash.sh`), the kit links them into `~/.freehand/hooks/agent-harness-kit/` and registers them in `~/.freehand/config.json`. It first backs that file up as `config.json.bak-<timestamp>`, and changes only its own entries. The backup holds the same secrets as the original, so delete it when you no longer need it. Without such a folder the kit never adds anything to `config.json`; it only removes entries it registered earlier. A source in `node_modules`, a package cache or the temporary folder gets no hooks, because it may be deleted.
- **Uninstall before you delete the source.** Freehand refuses every command when a `pre_bash` hook cannot run. If you move or delete the source folder, run `apply` with the new one, or `uninstall --apply`. After you move the Freehand home, run `apply` too: it replaces the entries that still name the old place. `doctor` reports a hook the kit registered whose file cannot run as an error.
- **An entry you changed is yours.** Once you add an argument to an entry of the kit's, or change its path or event, the kit no longer changes or removes it. `apply` adds its own entry beside it, `uninstall` keeps the hook links while any entry of yours mentions `hooks/agent-harness-kit`, and `doctor` warns that it does not check that entry.
- **Not yet confirmed by a live run.** The adapter follows the source of Freehand v0.2.2, read on 30 December 2026. Freehand runs on macOS and Linux and, as a preview, natively on Windows 10 and 11, where it runs commands and hooks in Git Bash. A hook on Windows must therefore be something Git Bash can run, such as a `.sh` file; a `.ps1` cannot be one. Freehand inside WSL has a home of its own: install the kit inside WSL for it.

Model families such as Kimi are not harnesses. They enter through the tier tables of harnesses that accept other providers.

## Credits

Sources of inspiration include the following projects and talks.

- [pstack](https://github.com/cursor/plugins/tree/main/pstack), [the earlier talk](https://www.youtube.com/watch?v=O_zcc6Xl12g) and [the longer interview](https://www.youtube.com/watch?v=7_kbBlaCQ9k&t=1303s) informed the investigation, correction and verification approach. The workflow skill code and business examples were written for this kit. Sources reviewed 2027-01-01. The independent challenges and verification of competing findings also draw on [interrogate](https://github.com/cursor/plugins/blob/main/pstack/skills/interrogate/SKILL.md) and [arena](https://github.com/cursor/plugins/blob/main/pstack/skills/arena/SKILL.md), reviewed 2027-01-02.

- [agulhas-labs/claude-plugins](https://github.com/agulhas-labs/claude-plugins) (Apache-2.0): pass/fail gates on handoffs, a fresh-context reviewer, one job per agent, and context-budget checkpoints.
- [A Medium article by Altair AI Solutions](https://medium.com/@altairaisolutions/fable-5-2-prompts-for-most-dangerous-llm-in-history-that-will-f-cking-change-you-full-c1b40a15c285) on configuring Claude Fable 5.2 for multi-agent work: routing subagents to cheaper models and keeping judgement on the main session.

## License

[MIT](LICENSE)
