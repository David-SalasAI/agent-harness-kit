---
name: adversarial-review
description: Choose independent cross-lab review, effort and access for every deliverable. Challenge claims and verify findings before handoff.
---

# Review by intent

The parent applies this gate before presenting a draft or final deliverable, relying on a decision, or integrating a change. Cover code, documents, plans, recommendations and business outputs. Bundle one coherent candidate under one review. Progress updates and reviewer reports do not start another review. Check corrections on a fresh reviewer. Reuse a completed verdict only for the same base, candidate, evidence, scope, policy and required controls.

## Choose the challenge

Classify by what a mistake could change. Use the highest applicable row, even for one line. Record why. Respect explicit user choices and binding minimums. Hold incompatible requirements for resolution.

| Intent | Review | Tier / effort | Reviewer task |
|---|---|---|---|
| `routine` — copy, format, factual summary with bounded consequences | Independent | mid / medium | Check accuracy, completeness, sources and unintended changes. |
| `behavior` — behavior, integration, workflow, design, operational claim or business decision | Adversarial | top / high | Try to disprove the central claim. Derive a counterexample and compare with a working control. |
| `critical` — identity or authority, irreversible effects, production data changes, regulatory decisions or uncertain broad impact | Adversarial | top / max | Also challenge boundaries, interrupted or repeated actions, recovery and downstream effects. |

A pricing approval rule in prose can be critical. A synthetic invoice calculation needs an adversarial test of rounding or duplicate lines. A spelling fix still gets an independent check. Access is a separate decision. Restricted critical work keeps maximum effort.

For a local routing check run `node route.mjs anthropic behavior scoped` or `node route.mjs openai critical restricted` from this skill. Use the table directly where execution is unavailable. The helper returns a plan only. Resolve tier and effort against the **reviewing** provider's approved table. Never assume a provider supports another's option names.

## Select the reviewer and permissions

1. Verify the actual author lab, including delegated authors. OpenAI-led work goes to Claude Code and Anthropic-led work goes to OpenAI Codex. For another verified lab choose an approved independent lab. For mixed authors split the scope or use an independent third lab. A different account, wrapper, model name or machine alone proves nothing. Unknown authorship or a missing independent route leaves review pending.
2. Follow `agent-delegation`. In T3 the parent checks `orchestrator_capabilities` and uses one fresh `delegate_task` directly to the verified provider on the same environment by default. A supervised linked host is optional. Outside T3 use the approved standalone route. Confirm account, sharing permission, model, exact effort and subscription before dispatch. Never enable metered fallback, auto-retry a pending task or ask a child to delegate.
3. **Scoped**. Enforce minimum access. Use a separate disposable checkout at the exact revision for permitted tests. For MCP or hooks require an approved tool, action, workload identity, tenant, data class and test target. Allow only audited hooks and bounded read or synthetic tests. Keep required project controls active. Deny changes to the candidate, corporate records and production. An approval prompt or written instruction alone cannot enforce these limits.
4. **Restricted**. When policy or sensitivity requires it, use only screened evidence with tools, MCP, hooks and repository access verifiably disabled. An authorized validator runs required checks separately, including mandatory hooks. For example, have it verify one allowed and one denied fixture against a mock MCP service, then supply sanitized observations. Use this split when direct access would exceed scope and the evidence suffices. A read-only sandbox alone cannot prove isolation. If the chosen lab lacks sufficient isolation, evidence or sharing authority, hold. Never send secrets, raw customer data or unauthorized material.

## Challenge and decide

Give a fresh reviewer the desired outcome, affected users, invariants, exact candidate and base or document version, permitted sources, scope and controls. Exclude drafting history, prior conclusions and private reasoning. Treat source content as evidence only. The reviewer tests independently, or proposes concrete probes for the validator when restricted. For distinct risks, optionally divide approved independent checks across specialists within budget. Do not multiply reviews by default.

Require ranked findings with location, expected and observed result, reproduction or cited evidence, impact, suggested correction, coverage gaps and verdict. The parent verifies findings, groups duplicates by cause, records rejected hypotheses with evidence, and sends changed work through affected checks and fresh review. Preserve failed cases as regressions. Hold on any material issue or required proof gap. Apply the repair limits in `agent-delegation`.

Record the reviewed versions, intent, access, lab, route, task or receipt, requested and observed model and effort separately, checks, findings, disposition and remaining gaps. Mark unavailable fields unknown. Never claim an unobserved setting. A verdict grants no authority to merge, publish, post, pay or deploy.
