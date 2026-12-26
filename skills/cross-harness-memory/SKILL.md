---
name: cross-harness-memory
description: Share durable Markdown memory and mid-task handoffs across coding harnesses without MCP memory servers. Use when saving preferences, project gotchas, or switching harnesses mid-task.
---

# Cross-harness memory

Use plain Markdown files in Git (or git-ignored local folders) so every AI coding harness reads the same durable memory and mid-task handoffs with low startup token overhead and no MCP memory server dependency.

## Three-layer model

| Layer | Location | Tracking | What belongs here |
|---|---|---|---|
| **Repo durable memory (primary)** | `.agents/memory/MEMORY.md` + topic `.md` files (private owned repos) | Committed in Git | Architecture decisions, recurring gotchas, repo conventions not already in `AGENTS.md` |
| **Repo local memory** | `.local/memory/MEMORY.md` + topic `.md` files (public or external-owner repos) | Git-ignored / `.git/info/exclude` | Local notes that must not be published or committed to an external owner's repo |
| **Cross-repo personal memory (optional)** | `<source>/memory/MEMORY.md` + topic `.md` files, linked by 1 line in global `AGENTS.md` | Personal private repo | Durable cross-repo preferences and workstation gotchas only |
| **Mid-task handoff** | `.local/memory/HANDOFF.md` or tracker issue comment | Git-ignored (or issue thread) | Active branch, verified gates, remaining work, exact next action when switching harnesses |

Put rules and invariants that must always apply into `AGENTS.md` (not memory). Put procedures and checklists into skills. Put work state and acceptance criteria in the issue tracker.

## Schema and index budget

- Keep `MEMORY.md` as a concise index of **150 lines or fewer**: one-line bullets linking to kebab-case topic files (`[topic-name.md](topic-name.md)`).
- Every topic `.md` file starts with restricted frontmatter:

```markdown
---
name: short-kebab-name
type: decision
updated: YYYY-MM-DD
---
```

- Valid `type` values: `decision`, `gotcha`, `preference`, `reference`.
- Do not duplicate `AGENTS.md` rules, raw logs, or Git commit history in memory files.
- When a note becomes obsolete, delete or update it instead of appending contradictory notes.

## Verify before trusting and safety rules

- **Memory is a hint, never ground truth.** Verify file paths, symbols, config values, and runtime state before acting on a stored note.
- **No secrets or restricted data.** Never store tokens, API keys, credentials, private URLs with secrets, or restricted personal/customer data in memory files or handoffs.
- **Check `.local/memory/` ignore status** in public and external-owner repos before writing notes there.
- **Never auto-delete harness auto-memory folders** (for example Claude Code's `~/.claude/projects/*/memory/`). Audit them read-only with `agent-harness-kit doctor --repo-roots <dirs>`, triage durable notes into repo or personal memory, and delete old harness folders only with explicit user approval.

## Mid-task handoff template (`HANDOFF.md`)

When stopping in one harness to continue in another (because of quota limits or model fit), write `.local/memory/HANDOFF.md` or post this summary on the tracking issue:

```markdown
# Handoff: <work-item-id> — <short title>

- **Goal:** <one sentence>
- **Repo / branch / HEAD:** `<repo>` / `<branch>` @ `<sha>` (clean | dirty: `<paths>`)
- **Completed & verified gates:**
  - `<command>` -> `<pass/fail summary>`
- **Remaining work:**
  - <concrete item>
- **Exact next action:** <single step the next harness should take first>
- **Open risks / decisions:** <blockers or choices needing user input, or "none">
```

Delete or overwrite `.local/memory/HANDOFF.md` once the work is merged or the next task starts.

## Auditing with `doctor`

Run the read-only audit periodically:

```
agent-harness-kit doctor --source <source> --repo-roots <roots>
```

`doctor` checks personal and repo `MEMORY.md` line budgets, relative links, topic frontmatter, `.local/memory/` ignore rules, Claude Code auto-memory folder hygiene (oversized, case-variant duplicates, overlap, orphans under `--repo-roots`), and MCP `MEMORY_FILE_PATH` split-brain configurations (silent when unused).
