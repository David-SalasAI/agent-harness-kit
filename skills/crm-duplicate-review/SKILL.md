---
name: crm-duplicate-review
description: "Review two customer relationship records for possible duplication and prepare evidence for a data steward."
---

# CRM duplicate review

Use this to compare two supplied records of the same type in one customer relationship management system. Start with the record IDs, relevant identity fields, source systems, and the current matching policy, including any authoritative unique identifiers. Confirm authorization to read both records in the selected tenant and business scope. Skip cross-tenant or cross-type comparisons and requests to merge, delete, or edit records.

1. Capture record IDs, field provenance, last verified or updated dates, and the review date. Follow the matching policy's normalization rules for comparison and retain the ability to trace every normalized field to its original source. Include only identifiers the review audience is authorized to see.
2. Apply the policy to each available field and mark the match, mismatch, or unavailable result. Shared contact channels, addresses, and similar names can help find candidates. Check whether record scope or lifecycle explains overlap, such as branches sharing a billing address. Flag missing, stale, ambiguous, or conflicting identifiers without filling them in.
3. Use the policy to recommend likely duplicate, distinct, or hold for verification. Name the rule and explain any judgment. Assign the decision to the data steward and specify the source check needed for a hold. Refer any later record changes to the steward's authorized workflow.

Return both record IDs, policy version, dated evidence by field, proposed classification, unresolved checks, and steward or intake owner.

## Worked cases

- On 2027-01-04, company records R-14 and R-19 have the same verified registry ID in extracts dated 2027-01-03. Policy CRM-2 allows a likely duplicate recommendation when the registry ID, legal entity scope, and record type agree and no authoritative field conflicts. Record the recommendation for the steward.
- Records R-20 and R-22 share a billing address. Their dated extracts (X-4 and X-5, both from 2027-01-03) contain different registry IDs, but X-5 describes an import whose ID verification is pending. Mark the registry evidence unresolved and hold. The steward checks the registry and whether the records cover different entities at one location.
