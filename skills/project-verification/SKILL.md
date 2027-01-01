---
name: project-verification
description: Map how to verify an existing project when a handoff, change, or release needs repeatable checks.
---

# Project verification

Use for an existing project whose important outcomes need to be checked again after changes, at handoff, or before release. Skip when the request is limited to verifying one isolated fact.

## Build and run the map

1. Identify the current artifact or revision, the normal entry points people use, the owners, and the approved environments. Gather the acceptance criteria, existing checks, and representative inputs. Flag conflicting expectations for the owner.
2. Map each important outcome to the steps to reproduce it, representative inputs, expected result and its source, evidence to save, and owner or prerequisite. Prefer existing checks and use the path people actually use. Include a failure or boundary case where mistakes matter.
3. Run the applicable checks on the specific revision in scope. Record the date, environment, evidence reference, and status for each row. Use pass, fail, or blocked. Give each blocked row its missing access, data, or decision.
4. Leave enough detail for someone else to repeat the checks. Reuse the map for later revisions and refresh affected rows when entry points or expectations change. Leave production access, external delivery, and acceptance with the authorized owner.

Return the revision and a map of outcome, entry point and inputs, expected result and source, method, evidence and status, and owner. Identify any required rows still open.

## Example

For a monthly reporting application, the map checks whether the export opens through the staff portal and whether the totals reconcile to the approved sample ledger. The portal check passes. When the ledger is unavailable, mark reconciliation blocked and keep overall acceptance open.
