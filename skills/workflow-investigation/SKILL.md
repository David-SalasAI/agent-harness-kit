---
name: workflow-investigation
description: Investigate an unexplained workflow failure by testing competing causes before choosing a fix.
---

# Workflow investigation

Use when a step fails, produces conflicting results, or works only under some conditions. Skip when the cause is established and the task is to apply an agreed fix.

## Investigate

1. Record one specific case, its expected and observed outcomes, when it happened, and the rule or reference that defines success. Keep the inputs, settings, and revision needed to replay it.
2. Reproduce the symptom with the smallest safe case. Compare it with a known good case from the same workflow. If replay is unavailable, separate firsthand observations from reports and state what evidence is missing.
3. List the plausible causes the evidence still supports. For each, write a prediction that would distinguish it from the others and an observation that would rule it out. Change one condition at a time where practical and record the actual result, including checks that failed to reproduce the symptom.
4. Report the strongest supported cause only after checking credible alternatives. If the same observation fits several causes, keep the conclusion open and identify the smallest next test.

Return the expected and observed outcomes, a table of cause, discriminating check, evidence, and disposition, then the supported finding or open question. Use copies or approved test environments and leave live changes to the workflow owner.

## Example

An intake dashboard count falls after a form update. Matching record IDs before and after import rule out dropped submissions. Replaying the same records with and without a date filter isolates the change in the count. If both filter and data updates occurred and the earlier inputs are gone, report the two remaining explanations and hold the root cause claim.
