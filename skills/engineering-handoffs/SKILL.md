---
name: engineering-handoffs
description: Checks, test integrity and review for code changes, whether an agent or the main session makes them. Use when implementing, fixing or reviewing code, scripts, infrastructure or tests, when writing a brief for an implementer or reviewer, and when deciding whether a change is done.
---

# Engineering handoffs

`agent-delegation` decides the role and tier; this skill decides what a code handoff must contain and what counts as done.

## Done means a check passed

- A change is done when the repository's documented checks pass on the revision being delivered. Take the commands from the repository (its `AGENTS.md`, README or CI workflow). If it has none, say so. Never report completion from reading the diff.
- A run in which no test executed is not a pass. In a compiled project, read the build line before believing a test result.
- Never edit, weaken, skip or delete a test, bypass a hook or silence a lint rule to reach green. Change a test only when the specified behaviour changed; if a test looks wrong and nothing in the specification explains it, say so and stop.

## End every implementer brief with gates

One line per required outcome:

`G<n> <outcome> — CHECK: <command> — EXPECT: <token>`

- Every outcome the task asks for gets a gate; a green suite does not prove each requested behaviour exists.
- Make the token specific: an exit code plus a count or string that only the right result prints.
- Outcomes no command can decide become manual gates for the reviewer.
- When the report comes back, the main session re-runs the runnable gates itself before accepting it.

## Negative gates

When a test is meant to pin a fix, add a negative gate: set the fix aside as a patch in a scratch directory (not the stash, which every worktree shares), run the test, expect it to fail, then restore the patch. A test that still passes without the fix pins nothing.

## Mutation checks for safety rules

Where the code enforces a safety rule (never delete a file it did not create, refuse a malformed input, check authorization first), prove that each rule has a test that fails when the rule is removed: break the rule on purpose, run the tests, expect a failure, restore it. Ask the implementer to report which rules it checked this way. The main session re-runs a sample of those checks itself rather than trusting the report.

## Slow checks

A subagent's prompt cache lasts minutes, so waiting on a long suite makes its next turn rewrite its whole context. The implementer's last gate is the narrow test covering its change. Send slow or full suites to a `runner` when the work is integrated. A red run goes to a fresh implementer together with the failures.

## Review before merge

- A consequential change gets a fresh `reviewer` before it merges. Give it the intended behaviour, the affected callers, what must keep working and what would break for a user, plus the diff or branch range, but not the plan or the reasoning. Invite a simpler solution or the removal of unnecessary code.
- The reviewer ranks findings (file:line, failure scenario, suggested fix) and ends with one verdict line: `merge-ready`, `merge-ready with lows`, `merge-ready after fixes` or `not merge-ready`.
- Resolve material findings with a fresh implementer and re-run the gates on the delivered revision. If material findings remain after two rounds, bring them to the user with a recommendation. If each round finds a new defect in the same mechanism, simplify or remove it instead of patching again.

## Shared machines

- Give scratch files, folders, ports and databases unique names, so concurrent agents do not collide.
- Stop only processes you started, by id. Delete only what you created, by exact path.
- Never run another agent's scripts or scratch files.
- Put build scratch in an ignored folder inside the worktree.
- A test that runs git removes `GIT_*` variables from the environment it passes on, so a suite started from a hook cannot write into the repository being committed.

## Repository specifics

Take commands, invariants and security boundaries from the repository's own `AGENTS.md` and CI configuration. They override anything general here.
