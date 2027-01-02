---
name: engineering-handoffs
description: Checks, test integrity and review for code changes, whether an agent or the main session makes them. Use when implementing, fixing or reviewing code, scripts, infrastructure or tests, when writing a brief for an implementer or reviewer, and when deciding whether an integration candidate is ready.
---

# Engineering handoffs

`agent-delegation` decides the role and tier; this skill decides what a code handoff must specify, verify and report before claiming integration readiness. Apply checks proportional to risk and keep routine work lightweight.

## Design and implementation

- The lead or architect states the user outcome, fixed business and design requirements, relevant risks, testable acceptance criteria and choices left open to the implementer. Avoid prescribing screens, algorithms or components unless those choices are requirements.
- The implementer tests through affected entry points and reports exactly what passed. A completed implementation handoff leaves the final integration decision to the orchestrator.
- **Stateful work:** test relevant transitions across interruption, restart, concurrent requests, duplicate delivery, partial completion, unavailable dependencies, lost responses and ambiguous outcomes. Demonstrate safe resumption and prevent duplicate effects. A lost response alone cannot justify repeating a write.
- **Authority boundaries:** first demonstrate an allowed action. Change one relevant fact such as identity, ownership, scope, permission, approval or funding. Exercise existing and new requests, saved results, retries and settlement where relevant. Reject obsolete authority and prove that legitimate access or recovery still succeeds. Include a positive control so denying everything cannot pass.

## Evidence for integration

- Distinguish work handed back, checks executed, independent review completed, integration-ready, merged, released and deployed. Each claim needs its own evidence. Passing checks or review grants no new authority to merge, release or deploy.
- Passing the repository's documented checks proves only what those checks exercised. Take commands from the repository (`AGENTS.md`, README or CI workflow); if it has none, say so. Never report completion from reading a diff.
- For the exact candidate revision, integration readiness requires the scoped acceptance criteria, applicable checks and required independent review with no open material finding or material verification gap.
- Record passed, failed, inconclusive and inapplicable results separately and explain every gap. A run that executed zero tests cannot pass. In a compiled project, read the build line before believing a test result.
- Never edit, weaken, skip or delete a test, bypass a hook or silence a lint rule to reach green. Change a test only when the specified behaviour changed; if a test looks wrong and nothing in the specification explains it, say so and stop.
- Provide a reproducible inspection path. For a browser experience, include prerequisites, start command, URL and expected view. For a CLI, include a runnable example and expected output. Label simulations and recorded replays clearly.

## End every implementer brief with gates

One line per required outcome:

`G<n> <outcome> — CHECK: <command> — EXPECT: <token>`

- Every outcome the task asks for gets a gate; a green suite does not prove each requested behaviour exists.
- Make the token specific: an exit code plus a count or string that only the right result prints.
- Outcomes no command can decide become manual gates for the reviewer.
- When the report comes back, the main session re-runs the runnable acceptance gates itself before accepting it.

## Negative gates and defect reproduction

When reproducing a material defect or pinning a fix with a regression check:

- Capture the regression check and fixtures, and demonstrate that the check fails for the intended reason with the fix absent.
- Retain the test and fixtures. Use isolated state (never a shared git stash, which every worktree shares) and reverse only the scoped fix in a scratch patch if needed.
- Restore the fix, demonstrate success, and rerun affected cases on every relevant integration candidate. A test that still passes without the fix pins nothing.

## Mutation checks for safety rules

Where the code enforces a safety rule (never delete a file it did not create, refuse a malformed input, check authorization first), prove that each rule has a test that fails when the rule is removed: break the rule on purpose, run the tests, expect a failure, restore it. Ask the implementer to report which rules it checked this way. The main session re-runs a sample of those checks itself rather than trusting the report.

## Slow checks and evidence reuse

A subagent's prompt cache lasts minutes, so waiting on a long suite makes its next turn rewrite its whole context. The implementer runs focused checks covering its change. The orchestrator verifies the runnable acceptance gates and arranges the full applicable suite on each integration candidate, using a `runner` where available. The `runner` reports what executed. Reuse evidence only when the revision, inputs, checks and relevant environment are unchanged. A red run goes to a fresh implementer together with the failures.

## Independent review and recovery

- Every candidate gets a fresh cross-lab `reviewer` under `adversarial-review` before delivery or integration. Give it the intended behaviour, affected callers, invariants, user consequences, what must keep working and the exact change (diff or branch range), never the plan or the reasoning. Ask the reviewer to derive additional failure scenarios independently, including risks the original brief omitted, and invite a simpler solution or removal of unnecessary code. Keep common evaluation fixtures independent of the implementation.
- The reviewer ranks findings (`file:line`, failure scenario, suggested fix) and ends with one verdict line: `Verdict: merge-ready`, `merge-ready with lows`, `merge-ready after fixes` or `not merge-ready`.
- Use fresh implementation and independent review contexts for repairs per `agent-delegation`. Carry ordinary in-scope repairs through validation automatically within the owner's authority and resource limits. Preserve failed results and record residual low-severity findings.
- Treat the initial submitted revision as cycle 1. Each revised submission after feedback adds a cycle; an unchanged rerun adds none. A review round is a separate event.
- Material findings block integration readiness until resolved. Escalate to the user with a recommendation after **two unsuccessful attempts to repair the same material finding**, before starting a third attempt. The initial submission is not a repair. A genuinely different finding starts its own count, and rewording a recurring defect must not reset its count. If repeated defects point to one flawed mechanism, reconsider, simplify or remove the design rather than patching again. Respect overall budgets, stricter owner policies and earlier escalation for a genuine decision or authorization boundary.

## Effort tracking

When measuring effort, track failed attempts, submitted revisions, elapsed time, agent time, available token usage and attributable costs through acceptance. Separate implementation, repair, review and shared overhead. Identify unavailable measurements and report the outstanding blocker without estimating a finish when a run stops early.

## Shared machines

- Give scratch files, folders, ports and databases unique names, so concurrent agents do not collide.
- Stop only processes you started, by id. Delete only what you created, by exact path.
- Never run another agent's scripts or scratch files.
- Put build scratch in an ignored folder inside the worktree.
- A test that runs git removes `GIT_*` variables from the environment it passes on, so a suite started from a hook cannot write into the repository being committed.

## Controlled comparisons

For controlled comparisons only (keep out of routine handoffs): isolate workspaces and input context, freeze initial criteria and shared interfaces before scoring, record what each builder actually received, preserve excluded runs and distinguish later probes. The orchestrator handles tracking that could reveal another brief. Use separate parent sessions for full per-method cost comparisons.

## Repository specifics

Take commands, invariants and security boundaries from the repository's own `AGENTS.md` and CI configuration. They override anything general here.
