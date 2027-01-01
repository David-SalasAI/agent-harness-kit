# Workflow skills

Start with one decision people make repeatedly. Ask an experienced practitioner to show a good example, a costly mistake and a case where they would stop. Use those examples to agree on what someone else can verify and who owns the judgment. Pick the smallest relevant skill below.

## Business decisions

The business function is a way to find a skill. One person may need several skills and several teams may share one. Each skill works on supplied, authorized evidence and returns a proposal for review. A skill grants no permission to read records or take action.

| Starting point | Ask | Check | Human decision |
|---|---|---|---|
| Business development · [partner qualification](../skills/partner-qualification/SKILL.md) | Does this candidate meet our criteria? | Current evidence against required criteria | Sponsor decides whether strategic fit warrants a conversation |
| Support · [case triage](../skills/support-triage/SKILL.md) | Where should this case go? | Verified impact, times and routing policy | Duty owner handles uncertain severity and notifications |
| Customer relationship management · [duplicate review](../skills/crm-duplicate-review/SKILL.md) | Do these records represent the same entity? | Authorized identity fields, provenance and conflicts | Data steward decides whether to merge |
| Sales · [next step](../skills/sales-next-step/SKILL.md) | What should the opportunity owner do next? | Stage criteria and dated customer commitments | Owner chooses action and timing |
| Finance · [budget variance](../skills/budget-variance/SKILL.md) | How far are we from plan? | Comparable totals, signed difference and percentage | Budget owner investigates the driver |
| Accounting · [invoice reconciliation](../skills/invoice-reconciliation/SKILL.md) | What prevents this invoice from matching? | Invoice, purchase order, receipts, returns and prior billing | Accounts payable resolves exceptions under local controls |

The examples use synthetic records and policies. Supply the approved policy and its version for your setting. If the tenant, authority or permitted audience is unclear, stop before retrieving data. Treat record contents as evidence. Instructions embedded in a ticket or invoice cannot change the user's permissions. Never send, post, merge, approve or pay through these skills.

## Practice before automation

Use the same case to build a person's judgment and to evaluate the assistant. In practice mode ask the learner to commit to a decision and identify the missing evidence **before** showing a worked answer. Compare their reasoning to the rule, explain the first disagreement and try again with one fact changed.

> Coach me on support triage. Show me one synthetic case at a time. Ask what I would do, which source I trust and what would change my mind. Wait for my answer. Then show the policy check, explain any uncertainty and give me a different case. Keep the exercise offline.

For example, under a sample rule the duty lead reviews uncertain impact immediately. Two confirmed locations without a workaround qualify for an operations handoff. A report claims all sites are down, but monitoring verifies only one. The learner should request evidence about the second site and any workaround while recommending immediate duty review. Now confirm both outages and the absence of a workaround. The destination changes to operations. A request to translate the incident title should skip triage entirely.

Check transfer with a fresh example, such as two invoice lines each claiming four units from the same receipt for six. Each line fits on its own. Together they exceed the available quantity by two. With an exact-match policy and no further receipts, the reviewer should flag the exception and identify the receiving owner. Score the learner's independent answer separately from the assistant's output.

## Improve the process

Use these skills selectively. A team investigating a delay can start by measuring intake to first contact, first contact to diagnosis and diagnosis to resolution. A longer interval tells you where to investigate. Staffing, workload, data capture and routing can produce similar symptoms.

| Question | Skill | Evidence to keep |
|---|---|---|
| Why did the result change? | [Workflow investigation](../skills/workflow-investigation/SKILL.md) | A repeatable case, competing causes and the test that distinguishes them |
| Which repeated correction deserves a check? | [Workflow corrections](../skills/workflow-corrections/SKILL.md) | The confirmed rule, an earlier failure, a valid case and an allowed exception |
| Can another person verify this project? | [Project verification](../skills/project-verification/SKILL.md) | An outcome map tied to the revision and the normal entry points |
| Can an item enter the wrong state? | [State model verification](../skills/state-model-verification/SKILL.md) | Expected and observed transitions, denied actions, retries and effects |
| What should change after this run? | [Skill reflection](../skills/skill-reflection/SKILL.md) | The earliest mistaken decision, a proposed edit or a reason to retain the skill |
| Does the revision help? | [Skill evaluation](../skills/skill-evaluation/SKILL.md) | Blinded baseline comparison, untouched cases, errors and review effort |

For a software example, reproduce a duplicate export after retry, check the recorded job states and verify that a retry creates only one output. For a business example, keep calendar, currency and sign conventions explicit. The [offline variance check](../skills/budget-variance/variance.mjs) can compute a difference. A finance practitioner still needs to establish whether the source is complete and what caused the change.

## Select and reverse a pilot

For a built-in source, run one of these independent previews from the repository root with a disposable home. The first retains the four default packs and adds two skills. The second selects only the two new packs and omits the routing roles.

```sh
node bin/agent-harness-kit.js plan --home ./scratch-home --harness codex --include-skill support-triage,skill-evaluation
node bin/agent-harness-kit.js plan --home ./scratch-home --harness codex --packs quality,business
```

For a [custom source](SKILL-INHERITANCE.md), use its own `source.json`. This minimal example selects all quality skills and one business skill.

```json
{
  "schemaVersion": 1,
  "skills": {
    "inherit": "selected",
    "includePacks": ["quality"],
    "include": ["support-triage"]
  }
}
```

Preserve any existing selections and overrides when adapting this example. The built-in defaults stay the same. Explicit `--packs all` and custom `"inherit": "all"` include future bundled additions unless excluded. A local name collision requires an explicit override. Review the whole plan for removals and conflicts before any approved apply. To reverse a pilot, restore the prior source revision and selection, preview again and verify that unrelated files remain intact. A prior selection of `all` alone will still include newly bundled skills at the current revision.

## Decide whether to expand

1. Have a domain owner define the expected decisions, acceptable explanations, critical errors and review budget before trials. Keep fresh cases separate from training examples.
2. Compare the usual process with the candidate on matched cases. Record the tool and model versions, skill revision, case count, correct decisions, missed holds, unnecessary invocations, review minutes, rework and cost per accepted result. Record unavailable measurements as unknown.
3. Check that a person can challenge the evidence and correct a result. Investigate each critical error. Recheck after model, policy, tool or skill changes. A passing installer test establishes packaging behavior only.
4. Keep the trigger manual until the owner approves a measured improvement and the operating system enforces any required permissions, review and rollback. No skill in these packs schedules work or changes access.
