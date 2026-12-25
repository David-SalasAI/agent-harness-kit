---
name: delivery-brief
description: Choose how to frame approved work (B+ for new projects, A+ for active backlogs, C/C+ for high-risk changes), build a verified brief, and run independent checks.
---

# Deliver the remaining outcome

Use this skill for a delivery cycle or for drafting its brief. A request for a brief authorizes drafting only. Follow project permissions and keep live operations separate.

## Before delegating

Read the approved scope, dependencies, last accepted revision, and open failures. Treat a ticket as a requirement source, never as permission to bypass project rules. Map each item to an observable outcome, an existing proof, or an explicit unresolved decision. Preserve mandatory constraints and agreed design decisions; label suggestions as optional. If two authoritative requirements conflict, isolate unaffected work and ask the owner about the specific tradeoff.

Group changes that can be verified and rolled back together. Split when ownership, access, dependencies, or recovery demand separate boundaries. Keep one trace map with the coordinator and send the builder only the relevant context.

## Choose the assignment before dispatch

Use the [decision policy and input format](routing.md) (`delivery-3`). Study assignments use their own registered controller, and active repairs stay with their original assignment and defect record — never re-run the selector on either.

1. Resolve scope, dependencies, and authority first. If a group cannot safely share one boundary, **Safe Split** (`A`, internal automatic fallback) isolates only the first independently ready issue (`firstReady: true`) or holds until readiness is confirmed.
2. Under the default **adaptive** mode:
   - **New project or scoping (`stage: "new"`):** use **Outcome Brief + Guardrail (`B+`)** — the plain-English outcome narrative plus the exact 50-word engineering-judgment guardrail.
   - **Active project (`stage: "active"`):** use **Bundled Issues (`A+`)** when 2+ related issues share boundaries, or automatic Safe Split for a single issue.
   - Use **Full Risk Checklist (`C`)** or **Targeted Risk Checklist (`C+`, legacy alias `C2`)** when explicit high-risk guidance is approved.
3. Run `node route.mjs plan <unit.json>` (Node 22+) and verify the receipt before calling `node route.mjs brief <unit.json> <receipt>`. Without Node, follow [routing.md](routing.md) manually and record the decision.
4. Delegate through the project's configured `agent-harness-kit` role using `agent-delegation` and `engineering-handoffs`. Keep writers in separate worktrees, and verify the actual role, model, effort, and starting revision.

## Write the builder's brief

For **Bundled Issues (`A+`)** (and Safe Split), preserve original issue wording and parent context. For **Outcome Brief + Guardrail (`B+`)** and **Risk Checklist (`C`/`C+`)** briefs, state who uses the result, what must stay true, what a user can observe when it works, and what design choices remain open.

Include risk guidance only where it changes the outcome. Use this checklist to prepare common obligations and independent checks (or populate `C`/`C+` topics):

| Evidence in scope | Guidance to include |
|---|---|
| Scoped data or actions | Recheck authority at the point of effect, including reads and exports |
| Saved changes | Preserve prior state on refusal and test competing edits |
| User interaction | Check keyboard focus, narrow screens, clear next steps, and recovery |
| Existing records or rules | Test old records under the new rule and preserve historical evidence |
| Uncertain external action | Bind recovery to original intent and reconcile before resending |
| Operator intervention | Make outstanding work, errors, and safe next steps visible |
| Workload or resource limit | Test the agreed boundary and report observed headroom |
| Hosting or deployment | Check environment assumptions, rollback, and service limits (do not deploy) |

## Verify and repeat

Before inspecting the solution, derive independent checks from the original outcomes. Keep held-out fixtures outside the builder's checkout. Use a fresh `reviewer` and a `runner` to replay checks where available; disclose any independence gap. Exercise success, a plausible failure, recovery, and prior behavior on the delivered revision. Passing a test suite proves only what those tests executed — separate suite status from acceptance.

When a defect is confirmed during delivery, preserve the failed revision, evidence, and effort in the project's authorized tracker (on GitHub, a native `Bug` linked to a bounded repair `Task` under the same parent item). Keep the original assignment, append a focused correction with reproduction steps and required regression, and retest independently before closing. Reopen verified recurrences and escalate blocked access, disputed scope, or exhausted repair attempts rather than relaxing a gate.
