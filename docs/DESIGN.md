# agent-routing-kit design

Status: first version (v0.1), tracked in issue #5. This document is the reference for later changes: decisions and reasons, boundaries and invariants, interfaces, rejected alternatives and open questions. Change it together with the code.

## 1. Premise: two levels of routing

1. **Across harnesses.** Many developers use several harnesses (Claude Code, OpenAI Codex, GitHub Copilot in its CLI and in VS Code, Google Antigravity, Hermes Agent) on the same project, hosted on GitHub or Azure DevOps. They switch to stay within each subscription's allocation, or because one model family is better value for a class of work.
2. **Within a harness.** Each subtask goes to the agent and tier with the best value and capability, which stretches the subscription's allocation.

**Billing mode decides what "best value" means.**

- A **subscription** route spends an allocation, often in rolling windows and sometimes in separate pools per model family. The goal is the most completed work before the allocation runs out.
- A **metered** route spends money on every token, through an API key or a router such as OpenRouter. The goal is the lowest cost per completed task, so the top tier is a cost decision as much as a capability one.

Billing belongs to the route, not to the harness, and many harnesses are mixed:

- Hermes Agent pairs subscription sign-ins with metered providers.
- Antigravity can spend paid credits beyond its quota.
- Claude Code and Codex run metered when configured with an API key.
- Custom harnesses built directly on a model API are metered.

v0.1 records this in the documentation and the defaults: metered tiers are chosen with cost in mind and flagged in the README. It does not yet model billing in the tier table. A `billing` attribute per harness or route, and billing-aware defaults, are open question 13.

The kit serves both from one source. Level 2 is the generator: roles map to tiers, adapters map tiers to models. Level 1 follows from generating the *same* roles for every harness, at user or project scope, and from three conventions the kit assumes:

- **Instructions that travel.** One canonical `AGENTS.md` per repository, with `CLAUDE.md` importing it (`@AGENTS.md`) and nothing pointing back, so every harness reads the same rules. The kit does not generate these files.
- **Skills every harness reads.** The same skill folders are installed where each harness looks (section 6).
- **Work state outside the harness.** State lives in the project's tracker (GitHub Issues or Azure DevOps work items) and the branch, never in one harness's memory. **Future feature, not built:** a tracker-neutral handoff convention (branch, gates passed, next action) taught by the skills, so a session in one harness can continue work begun in another. Nothing in v0.1 depends on a harness's memory, which keeps that door open.

## 2. Pipeline

```
roles/<name>.md ──┐
tiers/defaults.json ─┤                                   ┌─ write   agent files (per harness, per scope)
override file ───────┼─► settings + roles ─► plan ──────┼─ link / copy   skills
--set flags ─────────┘      (pure data)   (reads only)  └─ remove   only what the kit generated
                                              │
                                    apply executes the plan
```

`plan` and `apply` run the same planner, so the plan is exactly what apply does. Sources are parsed and validated in full before anything is planned; a malformed role, tier table or override stops the run with nothing written. One exception: `uninstall` needs no roles and no model settings, so it does not read the roles, and an override file it cannot read (malformed, or named but missing) is reported as a warning instead of stopping it.

| Module | Responsibility |
|---|---|
| `src/roles.js` | Parse and validate role sources |
| `src/tiers.js` | Tier and effort scales; validate, merge and resolve settings |
| `src/paths.js` | Harness homes, shared skills folder, project root, override file, `--set`; empty locations are errors |
| `src/files.js` | Walking a folder without following links; SHA-256 manifests of skill folders (text hashed with CRLF as LF) |
| `src/adapters/*.js` | One harness each: locations, rendering, recognising its generated files |
| `src/ownership.js` | **The safety rules**: what counts as the kit's own file, link, copy or staging item; whether a run lock is stale; removal that never follows links |
| `src/plan.js` | Build the list of actions; changes nothing |
| `src/apply.js` | Execute the actions, re-checking ownership before each change; replace skills through the staging folder, holding its lock for the run |
| `src/cli.js` | Arguments, output, exit codes; `run()` takes its environment as arguments |

## 3. Roles, tiers and efforts

**Role source** (`roles/<name>.md`): a restricted front matter block, then the instructions. The front matter is *not* YAML: each line is `key: value`, the value is the rest of the line taken literally; no quoting, lists, comments or continuation lines. Unknown or duplicate keys are errors. Keys: `name` (equals the file name; lower case, digits, hyphens), `description`, `tier`, `effort`, plus harness-specific keys written `<harness>-<key>` and declared by the adapter (`claude-tools`, `claude-disallowed-tools`, `antigravity-tools`).

**Tiers** a role may name:

| Tier | Meaning |
|---|---|
| `light` | Cheapest model that follows instructions: scripted, mechanical work |
| `mid` | The everyday capable model: research, implementation to a settled design |
| `top` | The most capable model: design-first work |
| `session` | The model of the session that delegates. Each harness table says how: its inherit keyword, `null` (leave it out), or a reference to another tier as the fallback |
| `harness-chosen` | Never pinned, in any harness. Not present in tier tables |

**Tier table** (`tiers/defaults.json`), one entry per harness: `models` maps `light`, `mid`, `top`, `session`; `efforts` maps `low`, `medium`, `high`. A model value is a model ID, `null` (write no model line: the harness decides), or `"@<tier>"` (use that tier's value; loops are rejected). An effort value is the harness's own word, or `null` (write no effort).

| | light | mid | top | session | efforts |
|---|---|---|---|---|---|
| `claude` | haiku | sonnet | fable | `inherit` | low, medium, high as written |
| `codex` | gpt-6-luna | gpt-6.2-sol | gpt-6.2-astra | `@top` | low, medium, high as written |
| `copilot` | `null` | `null` | `null` | `null` | `null` (agent files have no effort field) |
| `antigravity` | `flash` | `flash` | `pro` | `inherit` | `null` (no effort field) |
| `hermes` | `google/gemini-3.8-flash` | `anthropic/claude-sonnet-5.5` | `anthropic/claude-fable-5.2` | `null` (no route: the child inherits) | low, medium, high as written |

Antigravity accepts only `inherit`, `flash` and `pro`; the adapter rejects any other model value rather than let a misnamed model reach the harness. Hermes values are OpenRouter slugs (`vendor/model`, provider `openrouter`); `provider::model` selects another provider, for example `openai-codex::gpt-6.2-sol`. The slugs were taken on 27 November 2026 from Hermes Agent's own cached copy of the public OpenRouter curated catalog (fetched 2026-11-27T05:05Z): light is a fast, cheap model, mid a strong general model, top the entry that catalog marks recommended. They are defaults, not guarantees: users must check each slug against their own OpenRouter model list. `openrouter/auto` (the provider choosing the model) remains opt-in and untested, never a default.

So there are two ways to leave the model to the harness: a `null` in that harness's table (Copilot's default, for every tier), or the role tier `harness-chosen` (all harnesses). Model IDs appear only in this file and in users' overrides.

**Efforts**: the kit's scale is `low`, `medium`, `high`. Harness-only levels (Claude Code `xhigh`, `max`; Codex `xhigh`, `max`, `ultra`) are reachable by remapping, for example `harnesses.claude.efforts.high = "xhigh"`. They are not on the kit's scale because the routing policy reserves them for an explicit user request.

**Built-in roles**: `runner` light/low, `researcher` mid/medium, `implementer` mid/medium, `reviewer` session/high, `architect` top/high.

**Model families are not adapters.** A family such as Kimi enters through the tier table of a harness that accepts other providers: the user maps a tier to that model's ID in the override file. An adapter exists per harness (a file format and a set of locations), never per model.

## 4. Overrides and precedence

Built-in defaults < the user's override file < `--set` flags. At run time the **user's explicit model or effort instruction in the prompt always wins**: every supported harness lets a per-call or in-prompt choice override the agent file, and the kit sets nothing that blocks it.

All three layers share one shape, merged key by key:

```json
{
  "harnesses": {
    "claude":  { "models": { "top": "opus" }, "efforts": { "high": "xhigh" } },
    "copilot": { "models": { "top": "<a model name from Copilot's picker>" } }
  },
  "roles": { "implementer": { "tier": "top", "effort": "high" } }
}
```

- **Location**: `--config <file>`, else `AGENT_ROUTING_KIT_CONFIG`, else `%APPDATA%\agent-routing-kit\config.json` on Windows and `$XDG_CONFIG_HOME/agent-routing-kit/config.json` (default `~/.config/...`) on macOS and Linux. A named file must exist; the default one is optional. JSON, because Node parses it without a dependency.
- **`--set path=value`** uses the same paths (`--set harnesses.claude.models.top=opus`, `--set roles.runner.tier=harness-chosen`); the value `null` unpins. It lasts for that run only: the next `apply` without it regenerates from the file. Use the file for anything durable.
- Unknown keys, harnesses, tiers and efforts are errors that name the offending path. `uninstall` reports a broken override file as a warning and carries on (section 2).
- Not in v0.1: per-harness, per-role overrides. A tier remap covers the cases found so far.

## 5. Adapter interface

An adapter is one module exporting a plain object (documented in `src/adapters/index.js`):

| Member | Purpose |
|---|---|
| `id`, `title` | Identifier (tier table, overrides, `--harness`, `--<id>-home`) and display name |
| `homeEnv`, `homeDirName` | The harness's own home variable (or `null`) and its folder under the user's home |
| `agentExtension` | An agent file is `<role><agentExtension>` |
| `roleKeys` | Role front matter keys it accepts as `<id>-<key>` |
| `installMarkers` (optional) | Folders inside the home, one of which must exist for the harness to count as installed when no `--<id>-home` named the home (Antigravity: `antigravity`, `config`, because `~/.gemini` alone is also Gemini CLI's home) |
| `skillsMode`, `skillsModeReason` (optional) | `'copy'`: the harness loads only real skill folders, so its skills folder always receives copies, whatever `--skills` asks for, with the reason shown on each copy (Antigravity skips links) |
| `plugin` (optional) | `{ name, render(), isGenerated(text) }` for a harness that receives everything as one plugin the kit owns (Antigravity). `locations` then also returns `pluginDir`, with `agentsDir` and `skillsDir` inside it; the planner writes `<pluginDir>/plugin.json` before the agents and skills, reports anything inside the plugin the kit did not generate, and on uninstall removes the manifest last and then the plugin's empty folders (section 7, rule 13) |
| `defaultHome({ home, platform, env })` (optional) | The harness's default home when it is not `~/<homeDirName>` (Hermes); ignored under `--home` |
| `defaultHomeHint(platform)` (optional) | That default as `--help` shows it (Hermes: `%LOCALAPPDATA%\hermes` on Windows, `~/.hermes` elsewhere) |
| `homeFromEnv(value, { home, platform, env })` (optional) | Reads the harness's own variable as the harness does, returning the home or `undefined` for unset (Hermes: blank is unset, `~` and variables are expanded). Without it, a set variable must be non-empty |
| `userScopeOnly` (optional) | User scope only: at project scope, naming the harness with `--harness` is a usage error; when it is only implied by the default selection it is skipped, with a note |
| `bundle`, `renderBundle({ entries, skillsDir, mid })` (optional) | For a harness with no per-role agent files: one file `<agentsDir>/<bundle.name><agentExtension>` for all roles (Hermes). The planner and the safety rules treat it as one generated file with its own marker |
| `locations({ scope, home, project, agentsSkillsDir })` | Returns `{ agentsDir, skillsDir, extraSkillsDirs? }` for user or project scope. `skillsDir` is where the kit installs; `extraSkillsDirs` lists other skills folders the harness also reads (Copilot: `.claude/skills` at project scope) |
| `render({ role, model, effort })` | The file text; `model` and `effort` are `null` when not to be written |
| `isGenerated(text, roleName)` | True only for a file this kit generated for exactly that role |

**Adding a harness** (the latest two were Antigravity and Hermes Agent): one module, one line in the registry, one entry in `tiers/defaults.json`. The CLI flag `--<id>-home`, validation, planning, stale removal and uninstall follow from the registry. Verify the harness's file format and locations against its documentation or a real run first, and record the source in section 9.

Formats generated in v0.1:

- **Claude Code** `<role>.md`: YAML front matter `name`, `description`, `model`, `effort`, `tools`, `disallowedTools`; then the marker as an HTML comment; then the instructions.
- **Codex** `<role>.toml`: marker as a comment on line 1; `name`, `description`, `model`, `model_reasoning_effort`, `developer_instructions` (a literal multi-line string, or an escaped basic string when the text contains `'''`).
- **Copilot** `<role>.agent.md`: front matter `name`, `description`, and `model` only when the user pinned one; marker; instructions. No effort, no tools.
- **Antigravity** one plugin, `agent-routing-kit`: `plugin.json` is plain JSON (Antigravity reads it as JSONC) with `name` `agent-routing-kit`, a neutral `description`, and the marker `"generatedBy": "agent-routing-kit"`, a top-level field Antigravity discards without error (section 9). The plugin is only `plugin.json`, `agents/` and `skills/` (copies, section 8). Each `agents/<role>.md`: front matter `name`, `description`, `subagent: true`, `mainAgent: false`, `tools` (always written, a flow list of native names), `model` (`inherit`, `flash` or `pro`); marker; instructions. No effort. `tools` is derived from the role's Claude Code restrictions: an allow list (`claude-tools`) is translated, a deny list (`claude-disallowed-tools`) is subtracted from all six, and `antigravity-tools` (native names) overrides both. Translation: Read, Glob, Grep to `read_file`; Edit, MultiEdit, NotebookEdit to `edit_file`; Write to `write_file`; Bash to `run_command` and `manage_task`; WebSearch, WebFetch to `search_web`. A native tool is dropped when any Claude tool mapping to it is denied (the stricter reading). Unlike Copilot's, Antigravity's list is enforced, so the reviewer cannot edit. Only the six native names are ever written, because a misnamed tool can hang the subagent; an unknown name in `antigravity-tools`, or a role that maps to no tool, is an error at plan time.
- **Hermes Agent** `routing.agent-routing-kit.yaml` in the Hermes home: first line the marker as a YAML comment, naming the file itself; `skills.external_dirs` with the shared skills folder; `delegation.backend: model_map` and `delegation.backends.model_map.options`, one entry per role that has a model (`name`, `description`, `provider`, `model`, `reasoning_effort`); a comment for each role left to the session; a commented single-model `delegation` block (the mid tier) for use without the plugin. Hermes does not load the file (section 9): the user merges it into `config.yaml` and installs the plugin, and plan and apply say so. The file name ends in `.agent-routing-kit.yaml` so the stale-file scan of the Hermes home never opens `config.yaml` or any other Hermes file.

Files are written with LF line endings and no byte-order mark.

## 6. Scope and locations

`--scope user` (default) installs for the person; `--scope project` installs into a repository so the roles travel with it and appear in whichever harness opens it. Project files are meant to be committed.

| | User scope: agents | User scope: skills | Project scope: agents | Project scope: skills |
|---|---|---|---|---|
| Claude Code | `~/.claude/agents/` | `~/.claude/skills/` | `.claude/agents/` | `.claude/skills/` |
| Codex | `~/.codex/agents/` | `~/.agents/skills/` | `.codex/agents/` | `.agents/skills/` |
| Copilot | `~/.copilot/agents/` | `~/.agents/skills/` | `.github/agents/` | `.agents/skills/` |
| Antigravity | `~/.gemini/config/plugins/agent-routing-kit/agents/` | `~/.gemini/config/plugins/agent-routing-kit/skills/` (always copies) | `.agents/plugins/agent-routing-kit/agents/` | `.agents/plugins/agent-routing-kit/skills/` |
| Hermes Agent | `<hermes home>/routing.agent-routing-kit.yaml` (no agents folder) | `~/.agents/skills/`, named in `skills.external_dirs` | none (user scope only: `--harness hermes` is a usage error) | none |

- Harnesses that share a skills folder get one installation there; the plan names all its users. Folders are compared by real path (links resolved), so a folder reached through a link counts as the same folder. A harness also counts as a reader of a folder it reads but does not install into: at project scope Copilot reads `.claude/skills` (section 9), so `uninstall --harness claude` keeps the skills there.
- **Harnesses that are not installed.** At user scope, when `--harness` is not given, a harness whose home folder does not exist (`~/.claude`, `~/.codex`, `~/.copilot`, the Hermes home, or the folder given by `--<id>-home` or the harness's variable) is skipped and reported as "skipped: not installed (name it with --harness to install anyway)". Antigravity needs `~/.gemini/antigravity` or `~/.gemini/config`, because `~/.gemini` alone is also the home of Gemini CLI; a folder named by `--antigravity-home` counts by itself. Naming a harness with `--harness` installs it even when the folder is absent. Project scope acts on every selected harness. A harness skipped as not installed does not count as a reader of a shared skills folder, so a plain `uninstall --apply` removes the skills there; an installed harness left out by `--harness` still keeps them (section 7, rule 8).
- **Empty locations are errors.** `--home`, `--<id>-home`, `--agents-skills-dir`, `--project`, `--source` and `--config`, and the variables `AGENT_ROUTING_KIT_HOME`, `AGENT_ROUTING_KIT_CONFIG`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `COPILOT_HOME`, stop the run with a usage error when set but empty or blank, whether or not they are used. Treating an empty `--home` as absent would fall back to the real home and re-enable the harness variables. `HERMES_HOME` is the exception: Hermes itself treats a blank value as unset, so the kit does too and falls back to the Hermes default.
- Home resolution per harness: `--<id>-home`, then `--home` (or `AGENT_ROUTING_KIT_HOME`), then the harness's own variable (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME`, `HERMES_HOME`; Antigravity has none), then the real home. For Hermes the real home is `%LOCALAPPDATA%\hermes` on Windows and `~/.hermes` elsewhere, with `HERMES_DATA_DIR_SUFFIX` appended literally (`~/.hermes-channel-build-canary`), as Hermes resolves it; under `--home` it is `<home>/.hermes` on every platform, without the suffix. `HERMES_HOME` is read as Hermes reads it: trimmed, then `$NAME` and `${NAME}` (and on Windows `%NAME%`, matched case-insensitively) expanded, then a leading `~` (alone or before a separator) expanded to the home folder; the suffix is never applied. The kit refuses, with a usage error naming the variable and the value, any `HERMES_HOME` that is not absolute after expansion or still holds an unset variable (Hermes ignores such values, so writing anywhere would be a guess), and any value whose expansion Python's `ntpath`/`posixpath` and the kit could read differently: a single quote, `$$` (and `%%` on Windows) and a leading `~user`. The kit does not port Python's parser; it refuses and asks for an absolute path. Under `--home` or `--hermes-home` the variable is not read, so none of this applies. Hermes profiles can make Hermes use a non-default home even when `HERMES_HOME` is unset in the shell; in that case pass `--hermes-home`. **`--home` deliberately outranks the harness variables** and also relocates `~/.agents/skills` and the default override file, so a run pointed at a scratch home cannot reach the real one. Tests rely on this.
- **Antigravity gets its own plugin.** The live run of 27 November 2026 (section 9) showed that Antigravity reads the shared `~/.agents/skills` only in a project context and skips links there, while a plugin in `~/.gemini/config/plugins/` loads in the desktop app and the VS Code extension, inside and outside a project. The kit therefore installs everything for Antigravity as one plugin it owns, `~/.gemini/config/plugins/agent-routing-kit/` (`plugin.json`, `agents/`, `skills/`), and at project scope `<repo>/.agents/plugins/agent-routing-kit/`, the workspace plugin location in Antigravity's built-in documentation (not yet confirmed by a live run, section 11). It writes nothing to `~/.gemini/config/agents` or `~/.gemini/config/skills`, and Antigravity is not a reader of the shared skills folder for the shared-folder rules. The user can turn the plugin off on Antigravity's Customizations page; that choice is stored outside the plugin and survives a reinstall. Known limitation: in a project, Antigravity may list a skill twice when `~/.agents/skills` or the project's `.agents/skills` holds real copies of it (section 11).
- **Hermes reads the shared skills folder.** Hermes loads `~/.agents/skills` only when `skills.external_dirs` names it (the generated file does), and it keeps its own `<hermes home>/skills` for the Hermes curator, which the kit never writes. It counts as a reader: `uninstall --harness codex` keeps the shared skills while Hermes is unselected, unless a plain run skipped it as not installed.
- When a project agent and a user agent share a name, harnesses disagree: Claude Code uses the project's; Copilot CLI uses the personal one. Codex: not established. Installing both scopes is harmless because the content is the same unless the user's overrides differ.

## 7. Safety rules (invariants)

These carry over from the Windows-only predecessor and are enforced in `src/ownership.js`. A test must fail when one is removed.

1. **Plan-only by default.** `plan` changes nothing. `uninstall` changes nothing without `--apply`. Only `apply` and `uninstall --apply` write.
2. **Exact marker, own name.** A generated agent file carries `GENERATED by agent-routing-kit from roles/<role>.md - edit the source, not this file`, naming its own role: line 1 of a Codex file (as a `#` comment), or the first line after the front matter of a Markdown file (as an HTML comment). The Hermes file is one file for all roles: its marker is its first line (a YAML comment) naming the file itself, `routing.agent-routing-kit.yaml`, and `roles/*.md`; only a file of that exact name can be the kit's, so a marked copy saved as another `*.agent-routing-kit.yaml` file is foreign and is neither rewritten nor removed. Anything else is foreign, including a hand-written file that quotes the marker elsewhere, and a copy of a generated file saved under another name (its marker names a different role, or for Hermes, its name is not the bundle's).
3. **Foreign files are never overwritten or removed.** They are reported as "left alone".
4. **Own files are regenerated.** Hand edits to a generated file are overwritten on the next apply; the marker says so. Edit the source or the overrides.
5. **Stale files are removed.** A generated file whose role no longer exists in the source, and an installed skill that no longer exists, are removed. Consequence: one source per scope. `--source` *replaces* the built-in roles and skills; applying from two sources in turn makes each remove the other's files.
6. **Skills: links and copies are recognised separately.** The kit's link is a symbolic link or junction pointing at the folder of the same name inside the current skills source. The kit's copy is a real folder containing `.agent-routing-kit.json` with `"generatedBy": "agent-routing-kit"`, the folder's own skill name, and a manifest (`files`: each relative path with its SHA-256). A text file (one without a NUL byte) is hashed with CRLF converted to LF, so a project-scope copy whose line endings Git converted (`core.autocrlf`) still matches; a binary file is hashed as it is. Files are hashed in chunks, never read whole. Removing a link never follows it; only the kit's own copies are deleted recursively, and every link inside such a copy is unlinked first, so the removal never depends on how the recursive delete treats links.
7. **Edited copies are kept.** A copy whose files no longer match its manifest (a file added, changed or missing, or a link anywhere inside) is reported as "modified since installed; left alone" by `plan`, `apply` and `uninstall`, and is neither updated, converted to a link nor removed. `--force` replaces or removes such a copy, including anything added inside it; it applies only to the kit's own copy folders, never to foreign files or folders, and the executor applies it the same way. A marker without a manifest counts as modified. Agent files are not protected this way (rule 4).
8. **Shared folders.** `uninstall --harness codex` keeps the skills in a folder that an installed, unselected harness also reads; a harness skipped as not installed (its home is absent) does not keep them, and the message names every harness that does (section 6).
9. **Re-check before change.** The executor re-checks ownership, and for copies the manifest, immediately before each overwrite or removal, and again after moving a skill item aside (section 8); a failure in one change does not stop the others, and the run exits 1.
10. The kit creates folders as needed and never removes a folder it did not install, even when empty. It removes only its own staging folder (section 8), once empty, and its own plugin's folders after an uninstall, each only when empty (rule 13).
11. **No fallback to the real home.** An empty or blank location flag or variable is an error (section 6).
12. **Only "not found" means absent.** A path is absent only when inspecting it fails with ENOENT; any other error (no permission, a broken path) makes it foreign: left alone and reported. In the skills source, such an error stops the run: a source folder or `SKILL.md` that cannot be read must not look absent, or the plan would remove the installed skill as no longer existing.
13. **The kit's plugin (Antigravity).** The kit owns `<plugins>/agent-routing-kit/` only through its markers: `plugin.json` is the kit's only when it parses as JSON with `"generatedBy": "agent-routing-kit"` exactly, agent files carry their own marker (rule 2) and skills are the kit's copies (rule 6). When `plugin.json` is anything else (another plugin, JSONC with comments, a near-miss marker), or the plugin, `agents` or `skills` folder is a file, a link or unreadable, the whole plugin is left alone and reported: no manifest, agent or skill is written into it, and nothing in it is removed. Anything else inside the kit's plugin (a user's `rules/AGENTS.md`, an agent or skill the kit did not generate) is reported as "left alone" by `plan`, `apply` and `uninstall`; an edited skill copy is kept as in rule 7. Uninstall removes the kit's agents and skills, then `plugin.json`, then each of `agents/`, `skills/` and the plugin folder only when it is empty (a non-recursive removal), so the folder stays while anything foreign remains in it; a later uninstall removes those folders once they are empty. Skills inside the plugin are always copies, never links.

## 8. Skills: link or copy

`--skills auto | link | copy`, default `auto`:

- **Link** where it is sound: a symbolic link on macOS and Linux; on Windows a **directory junction**, which needs no administrator rights or Developer Mode (a Windows symbolic link needs one of them). Node creates both through `fs.symlinkSync(source, target, 'junction')`. Edits to the source are live.
- **Copy** in four cases, each stated in the output: (a) project scope, always: a link holds a path on one machine and does not travel with the repository; (b) in `auto` mode, a source that may not stay: one whose path (as given or resolved) has a `node_modules`, `_npx`, `dlx` or `dlx-*` segment, or that lies under the system temporary folder (`os.tmpdir()`). A package manager or a cleanup may delete or replace these and leave links dangling; (c) creating the link fails (a junction needs a local NTFS target), in `auto` mode only; (d) a harness that loads only real folders, always, whatever `--skills` says: Antigravity skips linked skills (section 9), so its plugin's `skills/` always receives copies, while other harnesses' folders in the same run are linked as usual. Otherwise, with `--skills link` the source is linked as asked, and a failure is an error.
- A copy is brought up to date by the next `apply`, unless it was edited since installed (section 7, rule 7). Switching mode converts the kit's own unedited link or copy to the other.
- **Staging folder.** New copies and links are prepared, and replaced or removed items are parked, in `.agent-routing-kit-staging` beside the skills folder (for example `~/.claude/.agent-routing-kit-staging` for `~/.claude/skills`), so on the same volume and outside the folder every harness scans: no harness loads a staging item as a duplicate skill. When the skills folder is itself a link, the staging folder sits beside the folder it points to. **The kit therefore needs write access to the folder that holds the real skills folder** (for example `~/.claude`), not only to the skills folder; without it the change fails with an error naming that folder, and nothing is touched. Items are named `<skill>.new-<random>` and `<skill>.old-<random>`. The kit creates the staging folder when it needs it and removes it once empty; if something other than a plain folder holds that name (a link or junction included), the change fails and nothing is touched, and the planner never looks for leftovers through it.
- **Replacing or removing an installed skill**, in this order (`src/apply.js`, `swapSkill`):
  1. The new copy (files copied with their modes, then the marker with the manifest) is prepared in the staging folder. For a link, a trial link is created there and removed, which shows before anything moves whether a link can be created on this volume (and, in `auto` mode, falls back to a copy if not).
  2. The installed item is renamed aside into the staging folder. If the rename fails, nothing has moved. On Windows, renaming a folder that holds an open file fails this way (EPERM); because a scanner or indexer briefly opens files just written, a rename that fails with EPERM, EACCES or EBUSY on Windows is retried a few times (about 0.3 seconds in all) before it counts. A file held open longer still makes the change fail, and the original copy stays complete and recognised.
  3. The renamed item is checked again: the kit's link, the kit's unmodified copy, or a modified copy with `--force`. If it no longer qualifies, or it has vanished, it is renamed back (when it still exists) and the change is reported as failed.
  4. The new item is put in place (for a removal there is none): a link is created directly at the target, which the system refuses (EEXIST) when anything is there; a copy is renamed into place only after checking that nothing is at the target.
  5. The old item is removed. If that fails, the new item stays in place and the result names the leftover in the staging folder.

  **Never overwritten:** a rename can silently replace what is at its destination (on Windows a folder or junction renamed onto a regular file replaces the file; elsewhere a symbolic link renamed onto a file does), so every rename into a target, including putting the original back, is made only after checking that nothing is there. For folders this leaves the moment between the check and the rename; links have no such window because they are created, not renamed, into place.

  **Guaranteed:** a failure before step 4 completes leaves the original at the target, with its marker and every file, and still recognised; the new item is discarded. If something appeared at the target in between, it is left as it is, the original is not put back over it, and the error names where in the staging folder the original was kept. If the original has vanished from the staging folder, the error says so instead. A removal in step 5 deletes links first and the marker last, so a removal that fails part-way leaves a backup the kit still recognises. **Not guaranteed:** the replacement is two renames, not one, so a harness that reads the skills folder between steps 2 and 4 can briefly see the skill missing; a run killed between those steps leaves the original in the staging folder and nothing at the target, which the next `apply` repairs by installing the skill again and removing the leftover.
- **Leftovers in the staging folder** are listed by every plan under "Left over from an interrupted run" and removed by `apply` and `uninstall --apply`, after the same re-check: any link named like a staging item (removing a link never follows it), a `.new-` folder, and an `.old-` folder carrying the kit's marker for that skill whose files match the manifest or are only missing some (a part-removed backup holds nothing the kit did not install). An `.old-` copy with added or changed files is the kit's but modified, so only `--force` removes it. Anything else in the staging folder is reported and left alone. These leftovers are planned even when the skills folder itself no longer exists.
- **One run at a time.** `apply` and `uninstall --apply` hold a lock file, `run.lock`, in every staging folder their changes use, created only if it does not already exist, for the whole run; `plan` takes no lock. Without it a second run could take the first run's `.new-` and `.old-` items for leftovers and remove them mid-replacement. When another run holds the lock, the run stops before changing anything and names the lock file. If a later staging folder is held, the locks already taken in this run are released first. Each lock records the run's process ID, machine name and start time; a run releases a lock only while it still holds exactly the content it wrote, never one another run has put there.
  - **Stale locks** (`src/ownership.js`, `lockHolder`; the planner and the executor judge alike). A lock last updated more than 10 minutes ago is stale when its process is not running. The process is checked only when the lock was taken on the same machine; a lock taken on another machine is judged by its age alone. A run refreshes the modification time of every lock it holds before each change, so a long run does not look abandoned to another machine.
  - **Breaking a stale lock** (`src/apply.js`, `breakStaleLock`). Deleting the lock after judging it would let two runs that judged the same stale lock both proceed: the second could delete the fresh lock the first had just created. Instead the lock is renamed aside to `run.lock.stale-<random>`, so only one contender moves it, and what was moved is compared with what was judged (content and modification time). If they match it is deleted, reported under "note", and the run tries again to create its own lock. If not, another run took a fresh lock in between, or its holder refreshed it: the moved lock is put back with a hard link (an exclusive copy where hard links are unsupported), which the system refuses when a newer lock is already there, and the run stops as for a held lock. A run killed in the instant between the rename and the deletion leaves a `run.lock.stale-` file, which the planner reports as not recognised and leaves alone; delete it by hand.
  - **In the plan.** Every plan lists a stale lock under "Left over from an interrupted run" as a removal, so `apply` and `uninstall --apply` take that folder's lock, and so remove the stale one, even when nothing else there changes. A lock that is not stale is listed as left alone, naming its process ID, machine, start time and how long ago it was last updated. Delete such a lock by hand only when no run is active.
  - **Best effort on shared or network folders.** The lock relies on exclusive file creation and on renames, which some network file systems do not make atomic, and a lock taken on another machine is judged by a modification time set by that machine's clock or the file server's, read against this machine's clock. A clock that runs more than 10 minutes ahead of the holder's can take a live lock for stale, and the refresh narrows but does not close that window. The kit does not probe the file server's time. Avoid running the kit from two machines at once against the same shared folder.
- **Not done: a record of what was moved aside.** Any link named like a staging item counts as the kit's and is removed (never followed). A sidecar file recording each item the kit moved aside would let the kit recognise only its own links, but it adds a second state to keep consistent with the disk (section 10); since removing a link never touches what it points to, the gain is small and the sidecar was left out.
- **The skills source is checked.** A skill source may hold only regular files and folders; a symbolic link or junction inside one, or at the top of the skills source in place of a skill folder, stops the run with an error naming it, rather than being followed or silently skipped. A file named `.agent-routing-kit.json` at the top of a skill is refused, because it would stand in for the copy's marker.
- A link whose source folder has moved is no longer recognised and is left alone; remove it by hand.

## 9. Verified behaviour and sources

Read on 27 November 2026; none of the pages shows a last-updated date.

| Claim | Source |
|---|---|
| Claude Code agents in `~/.claude/agents/` and `.claude/agents/`; fields `name`, `description`, `model` (aliases, a full ID or `inherit`), `effort` (low to max), `tools`, `disallowedTools`; a per-call model outranks the file; project outranks user on a name clash | `code.claude.com/docs/en/sub-agents` |
| Claude Code skills in `~/.claude/skills/<skill>/SKILL.md` and `.claude/skills/<skill>/SKILL.md` | `code.claude.com/docs/en/skills` |
| Codex custom agents in `~/.codex/agents/` and `.codex/agents/`; required `name`, `description`, `developer_instructions`; optional `model`, `model_reasoning_effort` | `developers.openai.com/codex/subagents` (redirects to `learn.chatgpt.com/docs/agent-configuration/subagents`) |
| Codex skills in `$HOME/.agents/skills` and `.agents/skills` from the working folder up to the repository root; symlinked skill folders are followed | `developers.openai.com/codex/skills` (redirects to `learn.chatgpt.com/docs/build-skills`) |
| Copilot CLI agents in `~/.copilot/agents/` and `.github/agents/`, as `.agent.md`; the personal agent wins a name clash | `docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/create-custom-agents-for-cli` |
| Copilot agent front matter `name`, `description`, `tools`, `model`; an unset model "inherits the default model"; tool aliases `execute`, `read`, `edit`, `search`, `agent`, `web`, `todo` | `docs.github.com/en/copilot/reference/custom-agents-configuration` |
| **Antigravity loads plugins everywhere.** A plugin at `~/.gemini/config/plugins/<dir>/` holding `plugin.json` (`name`, `description`), `skills/<skill>/SKILL.md` and `agents/<agent>.md` was loaded in the desktop app and in the VS Code extension, inside and outside a project: its skill and its agent were both listed, and the plugin appears on the Customizations page, where the user can turn it off. Loose files in `~/.gemini/config/agents/` also load as subagents, with or without `model: flash`. The shared `~/.agents/skills` is read only in a project context, and links and junctions there are skipped; outside a project the desktop app reads only its built-ins, `~/.gemini/config/skills` and plugins | A live run in Antigravity desktop 2.35.2 and its VS Code extension, 27 November 2026 |
| Plugin layout: `plugin.json` (required, parsed as JSONC; `name` defaults to the folder name, names share one global namespace and a clash silently drops one; unknown top-level fields are discarded without error), optional `README.md`, `skills/`, `agents/`, `rules/AGENTS.md`, `mcp_config.json`, `hooks.json`; the user's on/off choice is kept in `~/.gemini/config/config.json` keyed by the plugin's folder name, never inside the plugin. A plugin lives in a `plugins/` folder of a customization root, for example `.agents/plugins/` in a workspace, whose root is `.agents/` at the repository root | Antigravity's built-in skills `plugin` and `agy-customizations` (`docs/plugins.md`), installed with the app, read 27 November 2026 |
| Antigravity subagent files in `~/.gemini/config/agents/<name>.md` and `<repo>/.agents/agents/<name>.md`; front matter `name`, `description` (required), `subagent: true`, `mainAgent: false`, `tools` (omitted means a small read-only default set), `model` (`inherit`, `flash`, `pro` only); native tools `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task`, `search_web`; built-in names to avoid `self`, `browser`, `research`, `deepagent`, `review-agent` | Antigravity's built-in skill `migrate-agent-settings` (installed with the app) and `antigravity.google/docs/subagents`; read 27 November 2026 |
| **Partly resolved by the live run:** the built-in documentation places agents inside plugins and the web page gives `~/.gemini/config/agents`; both load, and the kit installs a plugin. Still unresolved: the migration skill says to drop `model`, while the workflow API lists the model tiers `inherit`, `flash_lite`, `flash` and `pro`; the live run showed only that `model: flash` loads. The kit keeps `inherit`, `flash`, `pro` (section 11) | An independent review of the adapters, 27 November 2026, citing the app's built-in documentation and skills; the live run of the same day |
| Antigravity customization budget of 20,000 tokens, larger skills excluded | Antigravity's built-in skill, read 27 November 2026 |
| Hermes Agent 0.22.5 (local source, 27 November 2026): home is `HERMES_HOME` (trimmed, blank meaning unset, expanded by `os.path.expanduser(os.path.expandvars(...))`), else `%LOCALAPPDATA%\hermes` on Windows and `~/.hermes` elsewhere with `HERMES_DATA_DIR_SUFFIX` appended literally to the default only (`hermes_constants.py`: `_expand_hermes_home`, `_platform_default_hermes_home`, `get_process_hermes_home`; `website/docs/reference/environment-variables.md`); no named, file-defined agents (`tools/delegate_tool.py`); one global `delegation.model`, `provider`, `reasoning_effort` (`tools/delegate_tool_config.py`); `skills.external_dirs` as read-only extra folders, `~/.agents/skills` the documented example (`hermes_cli/config_defaults.py`); per-task routes through the official `advanced-delegation` plugin: `delegation.backend: model_map`, `delegation.backends.model_map.options[]` (`name`, `description`, `provider`, `model`, `reasoning_effort`), optional `default`, installed with `hermes plugins install advanced-delegation` (`cli-config.yaml.example`, `plugin-catalog/advanced-delegation.yaml`) | The local Hermes source checkout |
| Hermes has no include or overlay mechanism for the user's `config.yaml`. The only overlay is the IT "managed scope" (`/etc/hermes`, or `HERMES_MANAGED_DIR`), whose values the user cannot override: the wrong layer for a user's routing | `hermes_cli/config.py` and `hermes_cli/managed_scope.py`, searched on 27 November 2026 |
| OpenRouter slugs for the Hermes tiers | Hermes Agent's cached copy of the public OpenRouter curated catalog, fetched 2026-11-27T05:05Z |
| Copilot skills in `.github/skills`, `.claude/skills`, `.agents/skills`, and personal `~/.copilot/skills`, `~/.agents/skills`; "supported locations depend on the surface" | `docs.github.com/en/copilot/concepts/agents/about-agent-skills` |
| Copilot lists the generated user-scope roles as spawnable when no model is pinned | A real run with the predecessor's output, same file format |

## 10. Rejected alternatives

- **Model IDs in role sources** (the predecessor's `claude-model`, `codex-model` keys): every model release would touch every role, and a user without access to a model would have to edit the package.
- **A YAML or TOML dependency** for sources and overrides: the restricted front matter and JSON need none, and the tool stays installable with `npx` and no dependency tree.
- **A state file listing installed files**, instead of markers: state can drift from the disk or be lost, and then the tool either orphans or wrongly deletes. The marker makes each file self-describing.
- **The marker as a comment inside the front matter**: uniform with TOML, but it relies on every harness's front matter parser accepting comments. The HTML comment after the front matter is proven in all three.
- **Always copy skills**: robust and uniform, but the repository's principle is to link where the platform allows, and a link keeps a checkout's edits live. Copy remains automatic where a link is unsound.
- **Windows symbolic links**: need Developer Mode or elevation. Junctions do not.
- **One fixed override location on every system** (`~/.agent-routing-kit.json`): simpler to document, but it adds a dotfile to the home folder and ignores each platform's convention. `~/Library/Application Support` on macOS was rejected in favour of `~/.config`, where command-line tools and dotfile managers expect it.
- **Acting on every harness at user scope whether installed or not** (the first v0.1 behaviour): it created `~/.codex/agents` and the rest for harnesses the user never installed. The kit now skips a harness whose home folder is absent and says so; detection by folder can be wrong, so `--harness` always overrides it.
- **Detecting edited skill copies by modification time**: times change on copy and checkout and are not reliable across platforms. The manifest of SHA-256 hashes in the copy marker is exact and needs no state file.
- **Mapping Claude tool names to Copilot tool aliases**: the aliases are documented but untested here, so roles restrict tools in Claude Code only.

## 11. Open questions

1. **Codex and the session tier.** The Codex documentation read on 27 November 2026 says an omitted `model` resolves as "an explicit spawn value, then the matching `[agents]` default, then the parent's value", which means leaving the model out inherits the session's model unless the user set an `[agents]` default. The built-in table still uses `"session": "@top"`, as the predecessor did, because that guarantees a capable reviewer whatever the `[agents]` default is. Switching to `null` is one line in `tiers/defaults.json`; it needs a real run and the owner's decision.
2. **Copilot in VS Code at project scope.** `.github/agents/*.agent.md` is documented for the Copilot CLI and repository agents; confirm by a real run that VS Code lists them, and that a pinned `model` name from one surface is accepted by the other.
3. **Project-scope skill duplication in Copilot.** Copilot reads both `.claude/skills` and `.agents/skills`, so a project installed for all three harnesses shows it each skill twice. Confirm whether Copilot de-duplicates by name; if not, consider installing project skills for Claude Code only when Copilot is not selected, or a single location.
4. **Codex name clashes** between `~/.codex/agents/` and `.codex/agents/`: precedence not established.
5. **`~/.codex/skills`** was described as deprecated but still loaded; the current skills page does not mention it. The kit never writes there.
6. **`CLAUDE_CONFIG_DIR` and `COPILOT_HOME`** are honoured as the predecessor honoured `CODEX_HOME` and `COPILOT_HOME`; the pages read do not name them. Confirm, or drop them.
7. **Copilot tool restrictions** (`copilot-tools` mapped to the documented aliases) once tested.
8. **Antigravity, still to confirm in the app.** The live run of 27 November 2026 settled the location: a user plugin loads everywhere, so the kit installs one (section 6). Still open: (a) that the five generated agents are listed with their tool restrictions enforced (the run used a test agent); (b) that `model: inherit` follows the session's model and `pro` is accepted (only `flash` was seen to load), whether `model` should be dropped as the migration skill says, and whether `flash_lite` becomes the light tier; (c) the project-scope plugin, `<repo>/.agents/plugins/agent-routing-kit/`, which follows the built-in `agy-customizations` documentation but was not part of the live run, and how it resolves against the user plugin of the same name (the documentation says workspace customizations win, and also that a plugin name clash silently drops one).
9. **Antigravity customization budget.** Skills beyond 20,000 tokens of customization are excluded without notice, and the kit does not measure it. A warning for long skill descriptions is a possible later feature.
10. **Hermes project scope.** The source shows a single `config.yaml` in the Hermes home and no project-level file, so Hermes is user scope only: `--scope project --harness hermes` is a usage error, and a project run that only implies Hermes skips it with a note. Hermes loads a repository's `.agents/skills` only from a trusted project folder; whether to add a project-scope reader is open.
11. **Hermes config merge.** The user merges the generated file by hand. A Hermes user-level include, or a scripted `hermes config` merge, would remove the step; neither exists in 0.22.5. Also open: the exact plugin install form on other Hermes builds, and whether the `session` tier should write a route that names the session's own model instead of none.
12. **Hermes model slugs** are defaults from a cached catalog and can be renamed or retired; users confirm them against their own OpenRouter list. `openrouter/auto` as a harness-chosen setting is untested.
13. **Billing as data.** Should the tier table carry a `billing` attribute (`subscription`, `metered`, `mixed`) per harness or per route? It would let the kit warn when a metered route maps a role to the top tier, and pick cheaper defaults for metered harnesses, including custom harnesses built on a model API. v0.1 documents billing (section 1 and the README) but does not model it.
14. **Antigravity duplicate skills in a project.** In a project context Antigravity also reads `~/.agents/skills` (and the project's `.agents/skills`), skipping links. When those folders hold real copies of the kit's skills (`--skills copy`, or any project-scope install for Codex and Copilot), Antigravity may list each skill twice: once from the plugin and once from the shared folder. The kit does not work around this; it is a known limitation. Linked skills in `~/.agents/skills` (the default at user scope) do not cause it, because Antigravity skips them.
