# Skill Inheritance & Private Extensions

> **Status: IMPLEMENTED (`v0.3.0`).**
> Implemented in `src/source.js` alongside selectable built-in packs (`catalog.json`). Custom `--source` directories without `source.json` keep exact v0.2 replacement behaviour.

## 1. Problem and verified baseline

A custom `--source <dir>` currently replaces the kit's entire `roles/`, `skills/`, and optional `global/AGENTS.md` source tree. While that gives full control, copying bundled portable skills (such as `engineering-handoffs` or `agent-delegation`) into a custom source causes drift: upstream improvements and bug fixes to bundled skills do not reach custom-source users unless they manually diff and re-copy each file.

### Verified current behaviour

- **Source selection (`src/cli.js`):** `prepare()` validates `--source` via `givenLocation(options.source, '--source')` (throwing `UsageError` on empty/blank values), sets `sourceRoot = source !== undefined ? path.resolve(cwd, source) : PACKAGE_ROOT`, then loads roles from `<sourceRoot>/roles`, skills from `<sourceRoot>/skills` (`ctx.sourceSkillsDir`), and default global instructions from `<sourceRoot>/global/AGENTS.md` (`resolveInstructionsSource` in `src/instructions.js`).
- **Ephemeral detection (`src/cli.js`, `src/plan.js`):** `isEphemeralSource(sourceRoot)` checks a single `sourceRoot` (whether it lies in `node_modules`, `_npx`, `dlx`/`dlx-*`, or `os.tmpdir()`). In `--skills auto` mode, an ephemeral source forces `skillsMode = 'copy'` for the whole run.
- **Skill discovery and planning (`src/plan.js`):** `listSkills(sourceSkillsDir)` collects every regular directory matching `NAME_PATTERN` that contains `SKILL.md` (refusing symlinks at the top of the source). `planSkills()` installs each listed skill into each deduplicated target folder (`skillFolders()`), and removes any previously kit-installed skill absent from `skills` (unless `uninstall` skips a shared folder still read by an installed, unselected harness).
- **Ownership and state (`src/ownership.js`, `src/apply.js`):**
  - Links are recognised by `skillState(target, sourceSkillsDir)` only when the symlink/junction target resolves to `path.join(sourceSkillsDir, name)`.
  - Copies carry `.agent-harness-kit.json` (`{ generatedBy: "agent-harness-kit", skill: name, files: { ...sha256 } }`). Line endings on text files are normalized to LF before hashing (`src/files.js`). Modified copies are never overwritten or removed unless `--force` is passed.
  - Replacements run through `.agent-harness-kit-staging` beside the real skills directory under an exclusive `run.lock`.
- **Adapters (`src/adapters/antigravity.js`, `src/adapters/hermes.js`):**
  - Antigravity sets `skillsMode: 'copy'` and installs inside `<antigravityHome>/config/plugins/agent-harness-kit/skills/` (default `~/.gemini/config/...` at user scope) or `.agents/plugins/agent-harness-kit/skills/` (project) because it skips linked skills.
  - Hermes Agent writes `skills.external_dirs` in `<hermesHome>/routing.agent-harness-kit.yaml` pointing to `agentsSkillsDir` (default `~/.agents/skills`, overridable via `--agents-skills-dir` or `--home`; user scope only).
- **Diagnostics (`src/doctor.js`):** `runDoctor()` checks global instruction pointers, installed skill health (`our-modified-copy` / broken links against `sourceSkillsDir`), Antigravity's 20,000-token startup ceiling (`ANTIGRAVITY_WARN_TOKENS = 12000`, `ANTIGRAVITY_ERROR_TOKENS = 18000`), and `--repo-roots` loops/bloat.
- **Docs (`README.md`, `SETUP-PROMPT.md`):** `README.md` documents `--source <dir>` as replacing built-in `roles/`, `skills/`, and optional `global/AGENTS.md` (while `SETUP-PROMPT.md` describes replacing `roles/` and `skills/`).

---

## 2. Evaluation of approaches

Three approaches were evaluated against the same criteria: backwards compatibility, upstream update fidelity, conflict honesty, harness compatibility (including Antigravity copies, 20k budget, and Hermes discovery), operational safety (links/copies/staging/uninstall), and implementation complexity.

| Criterion | 1. Full replacement + drift inspection | 2. Opt-in inheritance by skill name + private skills + whole-skill overrides (Recommended) | 3. Same-skill base + separated private extension |
|---|---|---|---|
| **Backwards compatibility (`--source` default)** | Unchanged | Unchanged unless `<source>/source.json` opts in | Unchanged unless extension files exist |
| **Upstream updates to uncustomized skills** | Manual: user inspects diff and re-copies files | Automatic on `apply` (or live via link) for inherited skills | Automatic base updates, but extension interaction must be re-verified every update |
| **Skill folders & symlinks (`--skills link/auto`)** | Preserved (`1 skill -> 1 link or copy`) | Preserved (`1 skill -> 1 resolved origin -> 1 link or copy`) | **Broken for extended skills:** cannot link one folder from two sources; forces synthesis/copy |
| **Conflict honesty** | Complete replacement; no silent merge | Explicit per-skill boundary; optional `basedOn` digest flags upstream drift on overrides | Risk of silent natural-language contradictions between base and appended extension |
| **Antigravity 20k budget & Hermes discovery** | Unchanged | One folder per skill; `doctor` audits combined startup tokens | Extended skills grow longer and duplicate structure, consuming more of the 20k budget |
| **Uninstall & staging ownership** | Unchanged | Small extension: per-skill origin + multi-root `skillState` check | Complex: composite manifest tracking two origins plus merge order |
| **Complexity & defect surface** | Lowest | Low–moderate, localized to source resolution and manifest metadata | High: composite hashing, Markdown section/frontmatter merging, conflict rules |

### Why Approach 2 is recommended and Approach 3 is rejected

- **Approach 1 (drift inspection only)** avoids changing installation semantics, but still forces every custom-source user to maintain duplicate copies of portable skills and manually port fixes on every kit release.
- **Approach 3 (same-skill base + private extension)** looks attractive on paper, yet fails practical constraints:
  1. Software cannot reliably detect or reconcile natural-language contradictions between a base `SKILL.md` and an appended private section (for example, conflicting escalation limits or tool constraints).
  2. Combining two sources into one installed skill breaks live directory links (`--skills link` / `auto`), forcing synthesized copies and composite manifests.
  3. Appending sections inside the same skill inflates `SKILL.md` size against Antigravity's 20,000-token ceiling and muddies provenance when reading an installed copy.
  4. In practice, private conventions belong in a **separate private skill** (for example `team-workflow`) referenced alongside inherited portable skills (`engineering-handoffs`, `agent-delegation`), rather than patching Markdown inside the same skill folder.
- **Approach 2 (opt-in inheritance by skill name, with explicit whole-skill overrides)** gives users the cleanest boundary: each skill name resolves to exactly one source directory (bundled kit skill or custom source skill), preserves native symlinks/junctions where supported, never guesses at Markdown merging, and explicitly flags upstream drift when an override pins `basedOn`.

---

## 3. Recommended design (Approach 2)

### 3.1 Opt-in manifest (`<source>/source.json`)

Custom sources without `<source>/source.json` keep **exact current replacement behaviour**: every skill comes from `<source>/skills`, and bundled skills absent from `<source>/skills` are removed on `apply`.

To opt in, a custom source adds `<source>/source.json`:

```json
{
  "schemaVersion": 1,
  "skills": {
    "inherit": "selected",
    "include": ["agent-delegation", "engineering-handoffs", "research-and-documents", "youtube-transcript"],
    "exclude": [],
    "overrides": {
      "engineering-handoffs": {
        "reason": "Custom compliance gate checklist",
        "basedOn": "sha256:4a91c3..."
      }
    }
  }
}
```

Field semantics (proposed):
- `schemaVersion`: must be `1` (unknown fields or versions fail validation at plan time, before any writes).
- `skills.inherit`: `"none"` (identical to omitting `source.json`), `"selected"` (recommended default when opting in: inherit the union of `include` and skills in `includePacks`), or `"all"` (inherit every bundled skill not listed in `exclude`).
- `skills.include`: array of bundled skill names to inherit (`"selected"` mode only; must be omitted or empty in `"none"` and `"all"` modes).
- In `"selected"` mode, `skills.includePacks` accepts catalog pack IDs. This selects the skills in each pack, including future additions. To limit adoption to specific names, use `skills.include` alone. See [workflow skills](WORKFLOW-SKILLS.md).
- In `"all"` mode, `skills.exclude` omits the listed bundled skills. Leave it empty or omit it for other modes.
- `skills.overrides`: map of `<skillName> -> { reason?, basedOn? }` (disallowed in `"none"` mode). In `"selected"` mode, every key in `overrides` must be selected by `include` or `includePacks`. Every `<source>/skills/<name>` folder whose `<name>` matches a bundled kit skill **must** be declared in `overrides` when `inherit` is `"selected"` or `"all"` (and `overrides ∩ exclude` is rejected, as is any `overrides` entry missing `<source>/skills/<name>` on disk). Requiring `overrides` whenever a local skill shadows any bundled skill name prevents stale duplicated skills from silently escaping drift checks.

Validation rules (fail closed with `UsageError` before planning changes):
- Reject unknown keys or invalid skill names (`NAME_PATTERN`).
- Reject non-empty `include` or `includePacks` outside `"selected"`, non-empty `exclude` outside `"all"`, and any `overrides` in `"none"`.
- In `"selected"` mode, reject any `overrides` key omitted from both direct and pack selections.
- Reject `overrides ∩ exclude` overlaps and any `overrides` key whose `<source>/skills/<name>` folder does not exist on disk.
- Reject any `<source>/skills/<name>` matching a bundled skill name that is absent from `overrides` (when `inherit` is `"selected"` or `"all"`).
- Reject malformed `basedOn` values (must match `^sha256:[0-9a-f]{64}$`).

### 3.2 Lifecycle and edge-case rules

| Case | Proposed behaviour |
|---|---|
| **Built-in user (no `--source`)** | Completely unchanged. |
| **Existing `--source` user (no `source.json`)** | Completely unchanged (full replacement). |
| **Private skill (only in `<source>/skills`)** | Resolved from `<source>/skills/<name>`, origin `private` (requires `<name>` not to match a bundled skill). |
| **Inherited skill (via `include`, `includePacks` or `"all"`)** | Resolved from `<packageRoot>/skills/<name>`, origin `bundled`. |
| **Explicit override (in `<source>/skills` AND `overrides`)** | Resolved from `<source>/skills/<name>`, origin `override`; `doctor` checks `basedOn` against current bundled skill `sourceDigest`. |
| **Undeclared name collision** | Plan stops with a `UsageError` naming the colliding skill and asking to either add it to `overrides` or remove the duplicate folder from `<source>/skills`. |
| **Excluded skill (`exclude` in `"all"`, or outside the selected names and packs in `"selected"`)** | Never installed; if previously installed by the kit, removed on next `apply` (respecting modified-copy protection). Recheck pack membership after upgrades. |
| **Renamed or removed bundled skill** | If named in `include` or `overrides`, plan fails closed with a clear error naming the missing bundled skill (no silent drop). If named only in `exclude`, `doctor` emits a warning. |
| **New bundled skill ships** | Under `"selected"`, a new member of an included pack joins the next apply. Other additions stay outside the selection but can still collide with a local skill. Under `"all"`, the next apply includes new skills unless excluded. |
| **Rollback to replacement mode** | Set `"inherit": "none"` or remove `source.json`, preview with `plan`, then run `apply`. |

Before upgrading a custom source, check for newly bundled names and membership changes in `includePacks`. For example, a local `support-triage` blocks planning in `"selected"` mode even when `business` is absent from `includePacks`. Rename the local skill or declare `support-triage` in `skills.overrides` and select it through `skills.include` or the `business` pack in `skills.includePacks`. When a skill leaves a pack listed in `includePacks`, it can fall out of the selection. Keep it in `skills.include` if it is still bundled and you want to retain it. Review `plan` for removals before applying.

### 3.3 Conflict detection: mechanical vs. human review

- **Mechanically detectable:**
  - Same-name collisions without an explicit `overrides` entry.
  - Missing upstream skill referenced in `include` or `overrides`.
  - Malformed `source.json`, invalid skill names, symlinks inside source folders, or `.agent-harness-kit.json` present inside a source skill.
  - Upstream drift on an override (`basedOn` digest differs from current bundled skill's manifest digest).
  - Modified installed copies (`our-modified-copy`) and Antigravity 20,000-token startup ceiling breaches.
- **Requires human review (explicitly not automated):**
  - Natural-language contradictions between a private skill and an inherited bundled skill (or between a skill and global `AGENTS.md` / repo `AGENTS.md`). The kit will **never** attempt to merge or reconcile arbitrary natural-language Markdown.

### 3.4 Canonical `sourceDigest` and observability in `plan` and `doctor` (without leaking private text)

- **Canonical `sourceDigest`:** Derived deterministically from `sourceManifest(dir)` (`src/files.js`, which hashes regular files in sorted relative-path order with CRLF normalized to LF for text files):
  ```text
  sourceDigest(dir) = "sha256:" + sha256(JSON.stringify(Object.entries(sourceManifest(dir)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))))
  ```
  `basedOn` in `source.json` must use this full `sha256:<64-hex>` string.
- `plan` and `plan --json` record only metadata per skill: `name`, `origin` (`bundled` | `private` | `override`), resolved `source` path, `sourceDigest`, and `upstreamStatus` (`in-sync` | `upstream-changed` | `untracked` when `basedOn` is omitted).
- `doctor` and `doctor --json` report:
  - Inventory of installed skills with `origin`, `sourceDigest` (12-hex prefix in human table, full `sha256:<64-hex>` in `--json` and drift messages so users can copy it directly into `basedOn`), and `upstreamStatus`.
  - Warnings when an override's `basedOn` digest no longer matches the bundled skill (`upstream-changed`), or when new bundled skills exist outside selected names and packs in `"selected"` mode.
  - Zero private file contents, skill bodies, or `override.reason` secrets are printed in `doctor` or `plan` output (keep `reason` optional and omitted from shared telemetry/logs, or display only counts/status by default).
- **Reviewing upstream changes before adopting:** When `doctor` flags `upstream-changed` for an override, the user runs a local `diff` between `<packageRoot>/skills/<name>` and `<source>/skills/<name>` (or copies the new bundled skill into a comparison path), decides whether to retire the override (moving private rules into a separate private skill) or update `basedOn` to the new bundled `sha256:...` digest printed by `doctor`.

### 3.5 Links, copies, ephemeral sources, adapters, budgets, and scope boundaries

- **Per-origin link vs. copy (`--skills auto`):** `isEphemeralSource` is evaluated **per skill origin** (`packageRoot` vs `sourceRoot`) rather than once globally. Example: running `npx harness-kit apply --source ~/my-context --skills auto` copies bundled inherited skills (since `packageRoot` is inside `_npx` / `node_modules`) while still linking private skills from `~/my-context/skills` (a stable path).
- **Multi-origin recognition (`skillState` & `.agent-harness-kit.json`):**
  - `skillState` checks whether an existing link points to **any** active origin for that skill name (bundled or custom source) rather than a single `sourceSkillsDir`.
  - Copy markers (`.agent-harness-kit.json`) remain backwards compatible (`{ generatedBy, skill, files }`) and optionally include `{ origin, sourceDigest }` so `doctor` can verify provenance without reading private source content when `--source` is omitted.
- **Antigravity & Hermes:**
  - Antigravity still receives copies of the resolved skill set inside its plugin (`skillsMode: 'copy'`), and `doctor` computes the 20,000-token startup ceiling over the resolved combined set (catching budget pressure from adding private skills alongside inherited ones).
  - Hermes continues discovering the single shared `~/.agents/skills` directory via `skills.external_dirs`; each skill remains one folder, so Hermes behaviour is unchanged.
- **Scope boundary (roles, global instructions, tiers, models):** Kept **outside** skill inheritance. Roles are tiny parameterised contracts (`roles/*.md`), tiers/models already merge cleanly via `config.json` and `--set`, and global instructions already link/import cleanly via `--instructions` / `<source>/global/AGENTS.md`. Including them in skill inheritance would add complexity without a demonstrated need.

### 3.6 Upgrades, interruption, rollback, uninstall, and public packaging

- **Staging & locking:** Unchanged (`swapSkill`, `.agent-harness-kit-staging`, `run.lock`). Each skill still resolves to one directory, so atomic swap and interrupted-run recovery work identically.
- **Modified copies & foreign items:** Unchanged. Switching a skill from `override` to `bundled` (or excluding a skill) still respects `our-modified-copy` unless `--force` is given, and never touches foreign directories.
- **Uninstall:** When run with `--source`, `uninstall` tolerates a missing or malformed `source.json` (matching how `uninstall` already tolerates broken config/roles in `src/cli.js`) and recognises links to both `PACKAGE_ROOT/skills` and `<source>/skills`. (Open decision #4 covers whether `uninstall` without `--source` should also recognise previously linked custom sources.)
- **Public packaging (`package.json`):** `package.json`'s `"files"` allowlist (`["bin", "src", "roles", "skills", "tiers", "docs/DESIGN.md"]`) never reads outside `PACKAGE_ROOT`, so private `--source` directories are never packaged or published.

---

## 4. Smallest reversible migration (synthetic example)

Consider a team currently maintaining a custom `--source` directory `~/team-context/` that duplicated `engineering-handoffs` and added `team-release`.

### Before (full replacement, prone to drift)

```text
~/team-context/
├── global/AGENTS.md
├── roles/                  # custom or copied roles
└── skills/
    ├── agent-delegation/   # copied from kit v0.1 (now stale)
    ├── engineering-handoffs/ # copied + customized locally
    └── team-release/       # team-only private skill
```

### After (opt-in inheritance + separated private skill)

1. Move team-specific release rules out of `engineering-handoffs` into `team-release` (or keep `engineering-handoffs` explicitly in `overrides` during transition).
2. Remove the uncustomized duplicate `agent-delegation/` folder from `~/team-context/skills/`.
3. Add `~/team-context/source.json`:

```json
{
  "schemaVersion": 1,
  "skills": {
    "inherit": "selected",
    "include": ["agent-delegation", "engineering-handoffs", "research-and-documents"],
    "overrides": {
      "engineering-handoffs": {
        "basedOn": "sha256:1111111111111111111111111111111111111111111111111111111111111111"
      }
    }
  }
}
```

### Expected `plan` (preview)

```text
agent-harness-kit plan (plan only: nothing is changed)
  source  /home/dev/team-context (inherits bundled skills via source.json)
  ...
Skills for Claude Code
  link    ~/.claude/skills/agent-delegation
          from <kit>/skills/agent-delegation (origin: bundled)
  link    ~/.claude/skills/research-and-documents
          from <kit>/skills/research-and-documents (origin: bundled)
  link    ~/.claude/skills/engineering-handoffs
          from /home/dev/team-context/skills/engineering-handoffs (origin: override)
  link    ~/.claude/skills/team-release
          from /home/dev/team-context/skills/team-release (origin: private)
```

### When an upstream kit update ships

- `agent-delegation` and `research-and-documents` update automatically (live via symlink, or re-copied on `apply`).
- `engineering-handoffs` stays on the local override; `doctor` reports `engineering-handoffs: override (upstream-changed: basedOn sha256:111111... != bundled sha256:222222...; copy bundled digest sha256:2222222222222222222222222222222222222222222222222222222222222222)`.
- `youtube-transcript` stays absent because it is not listed in `include`.
- **Rollback:** Delete `~/team-context/source.json` (or set `"inherit": "none"`), run `plan` to confirm, and `apply` to return to full replacement mode.

---

## 5. Approved decisions

The owner approved the following choices for implementation:
1. **Opt-in manifest location:** `<source>/source.json` (self-contained and portable across machines).
2. **Inheritance modes:** Ship both `"selected"` (with `include` and `includePacks`) and `"all"` (with `exclude`).
3. **Override drift tracking (`basedOn`):** Optional (`untracked` reported in `doctor` when omitted; `in-sync` or `upstream-changed` with the full bundled `sha256:...` digest when present).
4. **`uninstall` without `--source`:** Keep requiring `--source` on `uninstall` (deterministic; tolerates missing/malformed `source.json` with a warning).

---

## 6. Acceptance test plan (for future implementation)

When approved, add behavioral tests verifying:
1. Custom `--source` without `source.json` behaves identically to v0.2.0 (full replacement).
2. `source.json` with `"inherit": "selected"` installs bundled `include` skills + private skills and removes previously installed bundled skills omitted from `include`.
3. Same-name collision between `<source>/skills/<name>` and bundled skill without an `overrides` entry fails closed with exit code `2` (`UsageError`) and changes nothing.
4. Explicit `overrides` entry resolves to `<source>/skills/<name>`, and `doctor` flags `upstream-changed` when `basedOn` differs from the bundled manifest digest.
5. Missing bundled skill named in `include` or `overrides` fails closed before planning changes.
6. Excluded skill stays absent even in `"all"` mode when a matching bundled skill exists.
7. Mixed `--skills auto` with ephemeral `PACKAGE_ROOT` (`_npx`/`os.tmpdir()`) and stable `--source` copies bundled skills while linking private skills.
8. Antigravity plugin receives copies of all resolved skills, and `doctor` audits the combined startup token budget.
9. Hermes `routing.agent-harness-kit.yaml` keeps `~/.agents/skills` discovery unchanged.
10. Modified-copy protection (`our-modified-copy`), foreign-file preservation, staging recovery, and rollback (`inherit: "none"`) hold across all transitions.

---

## 7. Implementation brief (ready when approved)

- **Owner scope (new module + targeted edits):**
  - New `src/source.js`: parse and validate `<source>/source.json`, compute per-skill resolved origins (`bundled` | `private` | `override`), compute `sourceDigest`, and fail closed on collisions, invalid schemas, or missing upstream names.
  - `src/cli.js`: pass resolved skill map and per-origin `isEphemeralSource` flags into `ctx`; expose metadata in `plan --json`; allow `uninstall --source` to proceed with a warning if `source.json` is missing or malformed.
  - `src/plan.js`: resolve `action.source`, `action.mode`, and `action.origin` per skill; pass allowed source dirs to `skillState`.
  - `src/ownership.js`: extend `skillState` to accept multiple candidate source directories for link recognition; keep `.agent-harness-kit.json` backwards-compatible while optionally storing `origin` and `sourceDigest`.
  - `src/apply.js`: pass per-skill `action.source` / origin metadata to `buildCopy` and `swapSkill` re-checks.
  - `src/doctor.js`: resolve the skill map from `src/source.js` across `sourceSkillsCount`, `skillsHealth` (multi-origin `skillState`), and `antigravityBudget` (`source-estimate` fallback); report skill `origin`, `sourceDigest`, `upstreamStatus` (`in-sync` / `upstream-changed` / `untracked`), and available un-included bundled skills without printing private skill body text.
  - Docs & tests: update `README.md`, `SETUP-PROMPT.md`, `docs/DESIGN.md`, and add tests covering Section 6.
- **Gates for that future change:**
  - `npm test` passes across Windows, macOS, and Linux (Node 22, 24, 26).
  - Mutation checks confirm removing the collision check or `skillState` multi-origin guard breaks a test.
  - Fresh `reviewer` check verifies zero regressions to `--source` replacement semantics, ownership safety, and Antigravity budget checks.
