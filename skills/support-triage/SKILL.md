---
name: support-triage
description: "Triage a support case using reported impact and routing rules, and prepare an internal handoff."
---

# Support triage

Use this to categorize one open case and prepare a read-only internal handoff. Start with the case ID, symptoms and onset, affected users or workflow, current status, any known workaround, and the active severity and routing guide. Confirm the support queue, tenant, and permission to read its records and diagnostics. Skip if the request is to resolve the issue, change its record, or communicate with affected users.

1. Record the case ID, severity guide version, review time and time zone, and relevant case update, incident, or monitoring IDs with observation times. Distinguish what a reporter observed from what monitoring confirmed. Remove unnecessary personal or sensitive data from the handoff.
2. Identify the affected service, reported breadth, business impact, and workaround. Apply the supplied severity rule and routing table using verified facts. When the guide depends on a fact that lacks evidence, mark it unknown. Surface conflicting reports with dates and IDs and explain any provisional severity. If the reported impact may be urgent under the local policy, recommend immediate review by the duty owner while intake verifies the evidence.
3. Identify the receiving queue or duty owner for human review. Where routing is uncertain, assign the next verification to the intake owner and state the exact question. Leave updates, notifications, and external promises to the authorized team.

Return the case ID, symptoms, impact, severity and rule, confidence or unresolved evidence, owner or queue, and next verification or handoff step.

## Worked cases

- Case C-21 and monitor M-44 both show checkout unavailable across two locations as of 10:15 UTC on 2027-01-04, with no workaround reported. Guide SR-3 assigns severity 2 to a verified multi-location outage and routes it to service operations. Record the rule and handoff.
- Case C-22 reports a full outage at 10:05 UTC that day, while M-45 shows one failing location at 10:10 UTC. Hold the final severity. If SR-3 calls for immediate duty review of potential impact, recommend it while the intake owner verifies the second location and records the observation time.
