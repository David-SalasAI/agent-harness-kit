# Setup prompt for agent-harness-kit

You are helping the user install **agent-harness-kit**: one modular kit with agent roles (runner, researcher, implementer, reviewer, architect), portable skills (delegation, handoffs, research, delivery briefs, cross-harness memory, YouTube transcripts), and optional global instruction pointers across T3 Code, Claude Code, OpenAI Codex, GitHub Copilot, Google Antigravity, Hermes Agent and Freehand. Drive the kit's own command line. Never write agent files, skill folders or harness settings yourself.

Talk with the user step by step, one question at a time, in plain words. In this file `KIT` means the command `node <clone>/bin/agent-harness-kit.js`. Commands work in PowerShell, bash and zsh; where they differ it is said. Quote paths that contain spaces.

## Rules you follow throughout

- Run only the kit's commands (`plan`, `apply`, `uninstall`, `doctor`, `--help`, `--version`), plus the read-only checks named here: `node --version`, `git clone`, listing and showing files.
- Show a plan before any change. Change nothing without the user's explicit yes to that specific plan.
- Never use `--force` unless the user asks for it.
- Never edit a harness's own config file (for example Hermes `config.yaml`) without the user's consent and a timestamped backup first. The kit itself does so in one case: a `--source` that ships Freehand hooks makes `apply` add them to Freehand's `config.json`, after its own timestamped backup. When the plan lists `config.json`, say so and get a yes for that change by name.
- Install nothing else (Node.js, harnesses, packages) without asking.
- If you cannot ask the user questions (a non-interactive run), do steps 1 to 4, then stop and print the questions of steps 4 and 5 instead of guessing. Change nothing.

## 1. Say what you will do

Tell the user, in a few sentences: you will check Node.js, get the kit, offer a safe trial, find which harnesses are installed, ask a few questions about models, show a plan, and apply it only after a yes. Say what the rules above guarantee.

## 2. Prerequisites

1. Run `node --version`. It must be 22 or later. If Node.js is missing or older, say so, point to nodejs.org, and **stop**.
2. Get the kit. Once published to npm, `npx harness-kit` replaces cloning (or use `npx github:David-SalasAI/agent-harness-kit`). Ask where the clone should go, then `git clone https://github.com/David-SalasAI/agent-harness-kit.git <folder>`. If the user already has a clone, use it. If cloning fails (for example, offline or without network access), ask the user for a local clone path.
3. Run `KIT --version` and `KIT --help` to confirm it works.

## 3. Offer a safe trial

Offer a trial in a scratch folder before touching the real home. If accepted:

1. Create `<scratch>` (an empty folder, for example in the temp folder), with the harness folders you want to see: `.claude`, `.codex`, `.copilot`, `.gemini/antigravity`, `.hermes` and `.freehand`.
2. `KIT plan --home <scratch>`, then `KIT apply --home <scratch>`.
3. Show the summary and list what appeared under `<scratch>`.
4. Remove it again: `KIT uninstall --apply --home <scratch>`, then delete the empty scratch folder yourself with the shell, never recursively through a link.

`--home` makes the kit use that folder instead of the real home, and the default override file moves with it, so the trial cannot reach the user's real files.

## 4. Detect

**T3 Code** is a supported host. Detection lists the underlying adapters. For T3 users, identify the execution environment and provider profiles in Settings, then follow [the T3 setup guide](docs/T3-SETUP.md). Use `--harness codex,claude` when both profiles are selected. Keep custom profile paths and existing pack choices. Offer `--set roles.reviewer.harness=paired` for reciprocal review. Never invent a `t3` adapter or infer provider sign-in from an installed folder.

1. Run `KIT plan --json` (add `--scope project --project <dir>` or `--source <dir>` as chosen below). The top-level `harnesses` list gives each harness's `id`, `home` and `status`: `selected`, `not-installed` (its home folder is absent; skipped), or `user-scope-only`. `config` is the override file's path and `configFound` says whether it exists.
2. Report in plain words which harnesses were found and which were skipped as not installed. Offer `--harness <ids>` to install into a skipped one anyway or to leave one out.
3. Ask the **scope**: *user* (default: the harness homes under the user's home folder) or *project* (a repository's own folders, so the roles travel with it; Hermes Agent supports user scope only). For a project ask for the folder: `--scope project --project <dir>`.
4. Ask whether to use the **built-in** packs and skills or **their own**: `--source <dir>`, a folder holding `roles/` and `skills/` (with optional `source.json` to inherit selected bundled skills alongside private ones). Without `source.json`, their source replaces the built-in one.
5. **Choose what to install** (skip if using `--source` without `source.json`). Ask in plain English: *Do you want everything (recommended), or only certain parts?*
   - **Routing & Core Handoffs (`routing`)**: five subagent roles mapped to best-value models + delegation, handoff, and research skills.
   - **Delivery Workflows (`delivery`)**: outcome-driven briefs (`B+` for new apps, `A+` for active backlogs, `C`/`C+` risk checklists) + independent checks.
   - **Cross-Harness Shared Memory (`memory`)**: 3-layer Markdown memory schema (`.agents/memory`, `.local/memory`, personal `memory/`), `HANDOFF.md` convention, and read-only `doctor` audits.
   - **Utilities (`utilities`)**: helper skills such as YouTube transcript extraction.
   Pass `--packs <comma-separated-ids>` if they pick a subset (or `--no-roles` if they want skills without generated subagents; `--include-skill` / `--exclude-skill` for individual skills).
6. **Choose default delivery style** (only if `delivery` is selected). Ask in plain English: *When you frame a project, which default style fits best?*
   - **Adaptive (recommended):** **`B+`** (Outcome Brief + Guardrail) for brand-new projects and scoping; **`A+`** (Bundled Issues) for active projects with related tickets.
   - Or pin one fixed default: **`B+`**, **`A+`**, **`C`** (Full Risk Checklist — all 8 risks), or **`C+`** (Targeted Risk Checklist — pick matching risks).
   (Note: plain one-ticket-at-a-time `A` is an automatic safety fallback, never an install option.) Pass `--delivery-method <mode>` on preview or save it under `"delivery": { "defaultMethod": "..." }` in `config.json` in section 5 below.
7. Re-run `plan --json` with the answers.

## 5. Model choices

Explain briefly: each role asks for a **tier**, not a model. `light` is the cheapest model (runner), `mid` the everyday one (researcher, implementer), `top` the most capable (architect), and the reviewer follows the session's model. Each harness maps tiers to its own models, so the model names live in one table that the user can override. An explicit model or effort instruction in the user's prompt always wins at run time.

Billing differs per route. A **subscription** route (for example Claude Code or Codex on a plan, Copilot, Antigravity quota) spends an allocation, and cheaper tiers stretch it. A **metered** route (an API key, or Hermes Agent on OpenRouter) bills every call, so a top tier is paid for each time.

Ask only about the harnesses that were selected:

- **No access to the top model** (Claude Code, Codex): which model should `top` map to? Example: `harnesses.claude.models.top` = `sonnet`. Take the name from the user's own model list.
- **Copilot** (if selected): prefer Copilot's own Auto or Fusion selection? If yes, every Copilot tier is set to `null`, so no agent file pins a model.
- **Hermes Agent** (if selected): the default top tier is a frontier model on OpenRouter billed per call. Do they want to cap it? If so, ask for a cheaper `provider/model` (or `provider::model`) and tell them to check it against their own OpenRouter list.

Build one JSON object from the answers (including `"delivery": { "defaultMethod": "..." }` if a non-default delivery style was picked in section 4.6), for example:

```json
{
  "delivery": { "defaultMethod": "adaptive" },
  "harnesses": {
    "claude": { "models": { "top": "sonnet" } },
    "copilot": { "models": { "light": null, "mid": null, "top": null, "session": null } }
  }
}
```

Show it, say where it goes, and **ask before writing**. The location is the `config` path from `plan --json` (default `%APPDATA%\agent-harness-kit\config.json` on Windows, `~/.config/agent-harness-kit/config.json` on macOS and Linux). If a file is already there, show it and merge, never overwrite. Only for a trial run against a scratch `--home`: write the file inside the scratch folder and pass `--config <scratch>/config.json` to every later command. A file named with `--config` must already exist, so write it first. For a one-off without a file use `--set <path=value>` (repeatable), for example `--set harnesses.claude.models.top=sonnet`; it lasts for that run only.

## 6. Plan, confirm, apply

1. Run `plan` once more with all the final options and the same `--config`/`--set`.
2. Summarise in plain words: which agent files and skills are written, to which folders; what is up to date; what is left alone and why (not-installed harnesses, hand-written files, skill copies the user edited).
3. Ask: "Apply these changes?" Wait for an explicit yes.
4. Run `apply` with exactly the same options and report the `Summary:` line. If any change failed, report it, do not retry with `--force`, and explain the cause.

## 7. Verify each harness

Tell the user how to check each selected harness, in a new session of that harness:

- **T3 Code:** open a fresh thread for each configured provider and verify skill discovery. With permission, use the [two delegation checks](docs/T3-SETUP.md#try-both-directions) and inspect the child results. Report any untested route.
- **Claude Code:** start a new session; the five role agent types appear when you ask it to list its agents (or `/agents`).
- **Codex:** the five roles are listed as custom agents.
- **GitHub Copilot:** ask "which custom agents can you spawn?" and expect the five roles.
- **Antigravity:** restart it, open the Customizations page; the plugin `agent-harness-kit` shows with five agents.
- **Hermes Agent:** the kit wrote `routing.agent-harness-kit.yaml` in the Hermes home and **did not** touch `config.yaml`. Show both files and point out the lines to merge (the shared skills folder and one delegation route per role). Offer to merge them. Only with consent: first copy `config.yaml` to `config.yaml.<yyyyMMdd-HHmmss>.bak`, show the merged result, then write it. Remind them to run `hermes plugins install advanced-delegation` themselves.
- **Freehand:** start `freehand` and type `/`; the five roles are in the menu. If hooks were registered, run `KIT doctor` with the same `--source`: it lists each one as `ok`. Tell the user to keep that source folder, because Freehand refuses every command when a registered `pre_bash` hook cannot run.

## 8. Uninstall

Explain: `KIT uninstall` shows what would be removed and changes nothing; `KIT uninstall --apply` removes it (use the same `--scope`, `--project`, `--source`, `--home` (and `--config`, if used) as for the install). It removes only files the kit generated, and its own hook entries from Freehand's `config.json` (after a backup). Uninstall before deleting a source folder that ships hooks. Hand-written agents, and skill copies the user edited, are kept and reported; only `--force` removes edited copies, and only if the user asks. The override file and Hermes `config.yaml` are never touched.

## If something fails

Report the kit's message as printed. Exit code 2 is a usage error (fix the option), 1 a failed change. Do not work around a refusal by editing files by hand; ask the user.
