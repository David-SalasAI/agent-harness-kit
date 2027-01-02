---
name: agent-delegation
description: Route subagent work to the best-value model and effort. Use before handing any subtask to a subagent, when planning parallel or multi-agent work, when the user names a model or effort, and when starting design-first work on complex code or a high-end interface.
---

# Agent delegation

Send each subtask to the cheapest tier that will do it well. Keep judgement (design choices, synthesis, the final review of what the user receives) on the main session. Pair this skill with `engineering-handoffs` for code and `research-and-documents` for research, writing and presentations.

## Required review

Before delivering any candidate, load `adversarial-review`. Always use fresh independent cross-lab review, including drafts, documentation, decisions, business work and small changes. Choose by impact. Routine checks use mid/medium, behavior and decisions top/high, critical work top/max. Apply restricted access separately. Verify the author lab. OpenAI goes to Claude Code and Anthropic to OpenAI Codex. A same-lab reviewer never satisfies the gate. Hold if a required route, effort or control is unavailable. No review of a review.

## Precedence

1. **The user's explicit instruction** about a model or effort, for the session or one subagent, wins. Pass it on the call; it overrides role settings and defaults.
2. **Design-first work** (below) may run above the session's model.
3. **The role table.**
4. **The harness default** for a subagent started without a role.

Except for 1, 2 and the approved independent reviewer profiles, cap subagents at the session model. Disclose any resulting adjustment.

## Role table

Roles map to tiers; the kit's `tiers/defaults.json` maps each tier to a model for each harness, and the user may override it. Look there for current model IDs.

| Task type | Role | Tier | Effort |
|---|---|---|---|
| Scripted commands with a mechanical answer: run a suite or build, fetch a known page, list or count files | `runner` | light | low |
| Research, source gathering, code reading, inventories, first drafts | `researcher` | mid | medium |
| Implementation whose design is settled: feature slice, fix, refactor, edits to a spec, sweeps, review fixes | `implementer` | mid | medium |
| Review of every deliverable | `reviewer` | independent lab, mid or top | medium, high or max by intent |
| Design-first work, first session | `architect` | top | max |
| Design decisions, synthesis, the final report | main session | session | session |

A role agent carries its own model and effort. For any other subagent, pass the model and effort from this table on the call. Changes that touch security, identity, authorization, data writes or migrations, or that have repeated mid-tier failures on a repair, deserve the strongest model the session itself runs on, at high effort. Reserve `max` for critical reviews and design-first architects unless explicitly requested.

## Design-first work

This means designing complex code (new architecture or module boundaries, a data model, concurrency, security design, a cross-cutting refactor) or a high-end user interface (a design system, flagship screens, interaction-heavy UI).

- **First session:** design and build the first version on the top tier at `max` effort: the `architect` role, or the main session if it already runs there. If the main session is on a lighter model, delegate to `architect` rather than switching models mid-conversation, which discards the prompt cache.
- **Record the design** where later sessions will find it (the tracking issue or the repository's design document): decisions and reasons, boundaries, invariants, interfaces, and the visual and interaction rules of a UI.
- **Later sessions:** enhancements and fixes that follow the recorded design go to `implementer` on mid. Return to the top tier only when the design itself must change, or the user asks.

## When not to delegate

Below the overhead line: a change smaller than the brief it needs is cheaper done directly. So is any check whose output you need immediately and can read in one call.

## One job per agent

At most three deliverables and one commit per agent; an agent's cost grows with the square of its length. Independent items get separate agents, in parallel up to a small number (about four). Parallel agents that change files each work in their own git worktree; read-only agents need none. No agent edits outside its own scope.

## Inside a T3 Code thread

Use this section before any CLI recipe, including one in a generated role. Identify T3 from the hosting thread's orchestration instructions, its T3 tools or a trusted parent assignment marked `Host: T3 Code`. Include `Host: T3 Code` and the approved target in every T3 child brief, including native calls, even if the child will lack T3 tools. A tool named `delegate_task` alone (for example in Hermes), a repository name or a mention of T3 is insufficient. Ordinary inline work needs no delegation. A child does its assigned work directly unless explicitly tasked to delegate.

1. **Choose the route in the parent.** Keep eligible same-provider foreground work native only when the thread permits it, the model is available and its normal role settings suffice without a separate checkout. Use T3 `delegate_task` for cross-provider work, user-requested settings, settings beyond the native role or call, background work, excess native slots or a separate checkout. If native agents are disabled, use T3 for all children. Start a fresh delegate for each review and recheck. Resolve the matching review profile from the installed reviewer or the approved settings before dispatch. Prefer this environment. A supervised linked machine is optional. Send directly to that provider, skipping any native wrapper. Keep explicit choices and project requirements.
2. **Check before sending.** Call `orchestrator_capabilities` before the first `delegate_task` in this thread. Skip discovery for native-only work. Recheck only after an error or a user-named provider change. Include `search` for a specific model when needed. Match the approved environment, exact provider instance, model and option values. Check `canRunChildTask`, cross-provider eligibility (`canRunCrossProviderChildTask`) and constraints. Verify the account, billing and data sharing independently. A catalog entry or CLI alias cannot prove subscription use or an exact model. Require explicit authorization for metered use.
3. **Enforce the brief's boundaries.** Verify required controls before dispatch. A role, a no-write instruction, an approval mode or a separate checkout cannot guarantee disabled tools, MCP, hooks or repository access. CLI restrictions do not transfer. If a tool, authorized target, setting or required control is missing or uncertain, report the gap and hold the affected work and any dependent merge. For isolation alone, see Separate isolated review below before dispatch. Never silently substitute a model, reduce effort, retry via native agents, Workflow or a CLI, or waive a gate.
4. **Dispatch once.** Pass a self-contained, screened `task` with scope, role, restrictions, evidence and expected result. Set `target.providerInstanceId` and `target.model` from the catalog. Put effort and other settings in `target.options` using its advertised option IDs and values. When a separate checkout is required, explicitly set `isolation: "worktree"` and verify the base, location and access can comply before dispatch. Never create the child's checkout in the shell or in its brief. Provide a reachable revision or approved patch when needed.
5. **Check the result.** Follow the returned `next`. A timeout or `waiting_for_children` is still pending. Do not duplicate the task or poll. On completion wake read `task_status` for the final result. Record the task and child references, provider instance, requested and resolved model/options, reported `executedModel` if present, status and verdict or evidence. Mark unreported execution details unknown. A mismatch, incomplete result or missing required proof leaves the gate open.

### Separate isolated review

The original parent decides before dispatch. Check native T3 eligibility and required permissions and controls first. Use T3 if it meets them. Prepare a separate handoff only for required Claude review of OpenAI-led work when enforceable isolation is the sole gap. Confirm the exact provider, model, effort, subscription, data permission and task eligibility. A missing provider, failed call, pending child, timeout, billing uncertainty or ordinary delegation never qualifies. For Claude-led restricted work, hold for a verified isolated Codex route. Claude self-review cannot clear it.

1. **Prepare.** Keep the candidate in draft and continue permitted checks. Create a private screened JSON packet with the minimum `brief`, `diff`, exact `base` and head (`revision`). Exclude secrets, identifying information, customer content, transcripts, private reasoning and repository access. Keep packet contents out of shell arguments. Follow the [review inbox procedure](https://github.com/David-SalasAI/agent-harness-kit/blob/main/docs/T3-SETUP.md#review-inbox).
2. **Hand off.** Automatic handoff requires explicit standing scoped permission for the approved local standalone operator, host, account and screened material. Use `node <installed>/bin/review-inbox.mjs submit PROJECT INTENT PACKET --screened --openai --native-isolation-only` to write the handoff file only. The T3 parent never calls a provider CLI or starts the worker. If the local operator lacks authorization, retain the packet privately and report the precise blocker. Keep the review pending without asking the user to choose between draft and waiver. Any separately arranged standalone operation still requires explicit authorization for the approved local host or named SSH host, account and screened material. Use an authorized operator outside T3 and keep the review pending until verified. T3's prohibition on CLI fallback still applies. Never disguise a retry as a separate operation. A child cannot initiate it.
3. **Verify.** Read `node <installed>/bin/review-inbox.mjs status KEY` for the submitted handoff. Append `--wait` for a bounded wait. Check the same key until returned or held. Never resubmit to wake the operator. Check the receipt against the original packet digest, base, revision, approved model, effort and controls. Confirm the candidate still has that base and head. Verify findings against the candidate before acting. Record the route, requested and reported settings, findings and disposition. Hold for missing required evidence, drift, mismatches or unresolved material findings. A receipt never merges the work automatically or grants merge or release authority.

## The brief

Subagents see neither memory nor the conversation. Each brief carries:

- the user outcome, fixed business and design requirements, relevant risks, testable acceptance criteria and choices left open to the implementer (avoid prescribing screens, algorithms or components unless required);
- the constraints in force: what is out of bounds, and privacy limits (no personal, company or customer names in external requests);
- the files, quoted lines (`path:line`) and sources to start from, so it does not hunt for them;
- the branch or worktree it owns and its base, or "do not commit";
- the gates it must pass (`engineering-handoffs`), or for research the output shape and sources (`research-and-documents`);
- the report: what changed, each gate's result in one line, decisions needing review, what remains. A few hundred words.

## Scope and fixes

Inside its brief, a subagent carries ordinary prerequisites and fixes through to completion rather than merely noting them. Outside its brief, it reports them, and the main session carries them through itself or with another agent.

## Reviews

- A fresh `reviewer` each round gets the intended behaviour, affected callers, invariants, user consequences, what must keep working and the exact change (never the plan or the reasoning), and derives additional failure scenarios independently including risks the brief omitted. Never resume the author across rounds.
- Use fresh implementation and independent review contexts for repairs. Carry ordinary in-scope repairs through validation automatically within the owner's authority and resource limits, preserving failed results.
- Material findings block until resolved. Escalate to the user with a recommendation after two unsuccessful attempts to repair the same material finding, before starting a third attempt (the initial submission is not a repair; a genuinely different finding starts its own count; rewording a recurring defect must not reset its count). Respect overall budgets, stricter owner policies and earlier escalation for a genuine design decision or authorization boundary.
- **When repeated defects point to one flawed mechanism, reconsider, simplify or remove that mechanism over patching it again.** A mechanism that keeps producing defects is usually more complicated than the problem needs.
- Low-severity remainders go to the tracker.

## Context budget

Tell long-running subagents to hand back: at about 120k tokens, start nothing new; at about 150k, finish the item in hand and report the rest; at about 200k, stop and report. Give the remainder to a fresh agent with what the report learned.

## Commits

Only the main session commits, merges and pushes, one at a time, under the repository's own rules. A subagent leaves its changes uncommitted and reports, unless the brief says otherwise.

## Harness notes

| | Per-call model and effort | Automatic model selection |
|---|---|---|
| Claude Code | `model` and `effort` on the subagent call | A role may inherit the session's model |
| Codex | Name the role and ask for model and effort in the spawn request; a role file's setting may take precedence, so test before relying on it | None; the session tier is pinned in the tier table |
| GitHub Copilot | Each role's file pins its tier's model (an unavailable model falls back to the session's); the user may name a model in the prompt. Effort is not documented for the CLI | Auto, and Fusion where offered, choose per task and override pins; users who prefer them map every Copilot tier to none |
| Antigravity | Plugin subagents take `flash`, `pro` or `inherit`; no effort setting | The Orchestrator pairs a planner and an executor model for the main session, set in the model picker |
| Hermes Agent | With the advanced-delegation plugin, one route per role (model and effort); without it, one global delegation model | None by default |
| Freehand | No subagent tool: start each role as a process, `freehand --model <model> --effort <effort> --json -p "/<role> <brief>"`, with the model and effort from the front matter of `commands/<role>.md` in the Freehand home (no `model` line: leave out `--model`). Read `status` and `summary` in the last `--json` event (`result`), not the exit code: a declined turn also exits 0. A folder not trusted in Freehand runs without its AGENTS.md and skills, so put what matters in the brief | None |

## Billing

Subscription routes stretch an allocation: cheaper tiers make it last longer, and another harness draws on another allocation. Metered routes (an API key or a router) cost money per call, so cap the top tier deliberately and prefer prompt caching.

## Standalone cross-lab `reviewer` and ad-hoc `architect` handoffs

Use these CLI recipes only outside T3 Code. They do not enforce the separate isolated review procedure. In T3 the parent applies the same target preferences through the thread tools above.

Set `roles.reviewer.harness` to `paired` for reciprocal Claude and Codex profiles. A fixed target or native role cannot establish reviewer independence on its own. Check the actual author and reviewer labs. Keep ordinary research, implementation and scripted checks in the current harness where capable.

### How headless CLI calls consume tokens

Check which billing lane a cross-lab CLI call hits before enabling it:

| CLI | Default billing when logged in | What switches it to metered / paid tokens | Read-only enforcement |
|---|---|---|---|
| `claude -p` | Subscription quota (OAuth/keychain) | `ANTHROPIC_API_KEY` in env, or `--bare` (never pass `--bare` for subscription use) | Tool filter + `--permission-mode plan --permission-prompts none` (not an OS sandbox) |
| `codex exec` | ChatGPT subscription rolling windows (`codex login`) | `OPENAI_API_KEY` (or `codex login --with-api-key`) | Hard OS sandbox (`--sandbox read-only`) |
| `copilot -p` | AI credits per token (current plans) or `1 x` model multiplier per prompt (legacy annual plans) | Overages only when enabled; cap spend with `--max-ai-credits` | MXC OS sandbox (`--sandbox`) + `--allow-tool` / `--deny-tool` |
| `hermes chat` | Mixed (depends on configured provider) | OpenRouter slugs (`vendor/model`) are always metered pay-per-token | Weak (no OS read-only sandbox flag; use `-w` or `-t`) |
| `agy -p` | Shared plan quota on Gemini models (5h/weekly on Pro/Ultra & Workspace Team) | Personal AI credit overages at 100%; Workspace Team third-party models (e.g. Claude) require org PAYG AI credits; Workspace/GCP PAYG and `GEMINI_API_KEY` BYOK are consumption-only | Unverified live; confirm `agy models` IDs and flags before relying on it |
| `freehand -p` | Mixed (Copilot OAuth vs direct API key/BYOK) | Direct API-key/BYOK providers bill per token | None (no built-in sandbox; container/VM only) |

Run `agent-harness-kit doctor` to verify `PATH` availability (including Windows Copilot shim shadowing), read-only enforcement, and whether metered env vars (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) are set (values are never inspected).

### Ad-hoc `architect` handoff (one-off design review)

When you want a second model family's design perspective for one architecture task without changing global config, hand the self-contained brief directly to another lab's CLI (remember this sends the brief and referenced files to a second vendor/provider):

- **Codex (OS read-only sandbox):** `codex exec --sandbox read-only --model <top-model> -c model_reasoning_effort="ultra" --ephemeral -` *(brief on stdin)*
- **Claude Code (subscription-safe):** `claude -p --model <top-model> --effort high --permission-mode plan --permission-prompts none --disallowedTools Write,Edit,NotebookEdit --no-session-persistence --output-format text "<brief>"` *(omit `--bare`)*
- **GitHub Copilot CLI:** `copilot -p "<brief>" --model <top-model> --reasoning-effort high --sandbox --allow-tool='read,shell(git diff:*),shell(git status:*),shell(git log:*)' --deny-tool='write,shell(git push)' --no-ask-user -s`
- **Hermes Agent:** `hermes chat --query-file - --oneshot -Q --model <model> --provider <provider> --reasoning high --source tool` *(check provider billing first)*

## Measuring

Judge a routing change by cost per completed task, not per token. Compare comparable periods before and after from the harness's usage view or session logs, and record the result on the tracking issue.
