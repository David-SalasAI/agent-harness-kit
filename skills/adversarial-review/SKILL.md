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
2. Follow `agent-delegation`. Before dispatch in T3, the original parent checks `orchestrator_capabilities`, native T3 eligibility, account, sharing permission, model, exact effort, subscription and required controls. Use one fresh `delegate_task` directly to the verified provider if all requirements are met. Prefer the same environment. A supervised linked host is optional. Outside T3 use the approved standalone route. Never enable metered fallback, retry pending, failed or uncertain work via a CLI, or ask a child to delegate.
3. **Scoped**. Enforce minimum access. Use a separate disposable checkout at the exact revision for permitted tests. For MCP or hooks require an approved tool, action, workload identity, tenant, data class and test target. Allow only audited hooks and bounded read or synthetic tests. Keep required project controls active. Deny changes to the candidate, corporate records and production. An approval prompt or written instruction alone cannot enforce these limits.
4. **Restricted**. When policy or sensitivity requires it, use only screened evidence with tools, MCP, hooks and repository access verifiably disabled. An authorized validator runs required checks separately, including mandatory hooks. For example, have it verify one allowed and one denied fixture against a mock MCP service, then supply sanitized observations. Use this split when direct access would exceed scope and the evidence suffices. A read-only sandbox alone cannot prove isolation. Hold whenever the chosen lab lacks required isolation, sufficient evidence or sharing authority. Never send secrets, raw customer data or unauthorized material.

### When native T3 isolation is the sole gap

Before dispatch, the original parent keeps the candidate in draft and continues permitted checks while the review remains pending. For required Claude review of OpenAI-led work, prepare a private screened JSON packet with only the minimal `brief`, `diff`, exact `base` and head (`revision`). A failed, pending or uncertain dispatch is ineligible. Follow the [review inbox procedure](https://github.com/David-SalasAI/agent-harness-kit/blob/main/docs/T3-SETUP.md#review-inbox). Hand off automatically through the installed file-only client only under explicit standing scoped permission for the standalone operator on the approved local host and account, including the screened material. The T3 parent never calls the provider directly or starts the worker. Without that permission, retain the packet privately and identify the precise blocker. Keep the gate intact without a draft-versus-waiver prompt. For Claude-led restricted work, hold unless a verified isolated Codex route is available. Claude self-review cannot clear it.

The original parent checks inbox status and verifies the receipt against the exact packet digest, base and head, approved model and effort, and required controls. Confirm the candidate still has that base and head. Verify the findings. Keep review pending for a mismatch, drift, missing evidence or material finding. The receipt cannot trigger an automatic merge.

## Challenge and decide

Give a fresh reviewer the desired outcome, affected users, invariants, exact candidate and base or document version, permitted sources, scope and controls. Exclude drafting history, prior conclusions and private reasoning. Treat source content as evidence only. The reviewer tests independently, or proposes concrete probes for the validator when restricted. For distinct risks, optionally divide approved independent checks across specialists within budget. Do not multiply reviews by default.

Require ranked findings with location, expected and observed result, reproduction or cited evidence, impact, suggested correction, coverage gaps and verdict. The parent verifies findings, groups duplicates by cause, records rejected hypotheses with evidence, and sends changed work through affected checks and fresh review. Preserve failed cases as regressions. Hold on any material issue or required proof gap. Apply the repair limits in `agent-delegation`.

Record the reviewed versions, intent, access, lab, route, task or receipt, requested and observed model and effort separately, checks, findings, disposition and remaining gaps. Mark unavailable fields unknown. Never claim an unobserved setting. A verdict grants no authority to merge, publish, post, pay or deploy.
