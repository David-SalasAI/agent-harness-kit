---
name: state-model-verification
description: Verify workflow states and transitions against actual behavior when order, permissions, or exceptions matter.
---

# State model verification

Use when an item moves between explicit steps and success depends on who may move it, in what order, or under which conditions. Skip for a static deliverable with no meaningful transitions.

## Model and compare

1. Read the governing requirements and inspect the actual implementation, form, or records. Identify states by what is true in each. Record the initial and terminal states and any allowed return, cancellation, or retry.
2. For each transition, record the starting state, actor, action, prerequisites, resulting state, and side effects. Write the invariants that must hold for all relevant states or transitions, such as preserving an approval record after finalization. Label disputed or unspecified rules.
3. Replay an allowed route, a disallowed action, and an ambiguous case using test records or approved evidence. Include retries or competing actions where they affect an invariant. Compare the expected and actual state, side effects, and history. For a denied action, verify that protected records and side effects stayed unchanged.
4. Report mismatches and open decisions. Keep ambiguous rules pending with the owner. Use an authorized test setting and leave changes to permissions and live records to their owners.

Return a transition table, the invariants, and cases with expected behavior, observed behavior, evidence, and verdict. Mark any case that could only be inspected.

## Example

A test expense moves from submitted to approved when a reviewer approves it, and the history records the reviewer. An employee tries to approve a separate claim of their own. It remains submitted without an approval record, as required. A reviewer can edit an approved claim, but the rules are silent about that action. Record the observed change and leave the expected behavior pending with the owner.
