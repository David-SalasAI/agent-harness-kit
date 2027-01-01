---
name: skill-evaluation
description: Compare skill versions with blinded scoring and holdout cases before adopting a workflow change.
---

# Skill evaluation

Use when deciding whether a proposed skill or revision improves real task outcomes. Skip when the work is still limited to diagnosing one run or drafting possible edits.

## Compare outcomes

1. Define the baseline and candidate, success criteria, critical failures, and the time or cost budget before running either. Select representative successes, boundary cases, and negative triggers where the skill should stay inactive. Reserve unseen cases for final scoring and keep them out of revisions.
2. Run both variants on matching inputs in fresh contexts. Keep the model, tool access, settings, and scoring criteria fixed. Simulate external actions in an approved test setting. Repeat runs where variability could change the decision and record any unavoidable differences.
3. Hide variant labels and shuffle outputs before scoring. Have a reviewer score task completion and errors against the same rubric. Track false activations, time, tool use, and cost separately. Note sample size and gaps.
4. Apply the criteria to the holdout results. Hold adoption if a critical case fails, costs exceed the budget, or the evidence is inconclusive. If holdout results guide a revision, use a fresh holdout for the next decision. Share sanitized evidence and leave adoption to the owner.

Return variants, case coverage, rubric, per-case scores and evidence, cost, and the adoption or hold recommendation.

## Example

A revised scheduling skill resolves availability conflicts more often within budget and stays inactive on requests to summarize a calendar. It meets the agreed holdout criteria. If it initiates scheduling on a summary-only holdout, record the false activation and hold adoption under the agreed critical-failure rule.
