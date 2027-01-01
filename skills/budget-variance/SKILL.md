---
name: budget-variance
description: "Compare actuals with one approved budget and explain the signed variance for a matching period and account."
---

# Budget variance

Use this to review actual and budget amounts for the same entity, account, period, currency, and accounting basis. Start with those dimensions, the actuals extract, one approved budget version, and the currency scale supplied explicitly for both amounts (for example, scale 2 means 100 minor units per major unit). Confirm the accounting workspace or tenant, authorized sources, and reporting audience. Skip forecasting, currency conversion, and comparisons that require combining budget versions. Keep the review read-only.

1. Record the approval reference, approved version, actuals snapshot ID, extraction or effective dates, and whether the period is open or closed. Compare matching dimensions and scale. Require signed integer minor units for both values. Hold if evidence is missing, amounts conflict, the version is unapproved, or dimensions or scale differ. An explicit zero is a valid value.
2. Compute the signed variance as actual minus budget in minor units. When the budget is nonzero, divide the delta by the absolute budget and express the result as a percentage. When the budget is zero, report the percentage as undefined. Label the percentage precision if rounded. Show the inputs and preserve the sign of the delta and the percentage.
3. Apply any supplied investigation threshold with its policy reference. A sign alone gives the direction of the difference. Use the account context to explain the business effect and cite evidence for any proposed driver. Mark unverified drivers as questions and assign their review to the budget owner or finance contact.

Return the dimensions, source IDs and dates, signed actual, budget and delta with scale, percentage or undefined status, any policy interpretation, and the follow-up owner and action.

## Check the arithmetic

With Node.js 22 or later, run `node variance.mjs` from this skill folder with a UTF-8 JSON array like [example.json](example.json) on standard input. For the sample, use `cmd.exe /d /c "node variance.mjs < example.json"` in PowerShell or `node variance.mjs < example.json` in a POSIX shell. File redirection preserves the input bytes. A PowerShell text pipeline can transcode non-ASCII characters and lose distinctions between records. Expect a delta of 12500 minor units and 12.50 percent.

Stream authorized real data directly to standard input using a byte-preserving method. Never store real inputs or outputs in a skill folder or source checkout. If you need a temporary input file, create it in a private, authorized location outside both and redirect from its path. Dispose of only your own temporary file according to the applicable retention rules.

Supply exactly two pre-aggregated totals with distinct source IDs and matching scope fields. Encode each `minor` amount as an integer string, use a three-letter uppercase currency code, and supply `scale` as a nonnegative integer. The checker uses actual minus budget and rounds percentages to two places, ties away from zero. A zero budget yields `null` for the percentage. A failed check emits a reason on standard error and exits with code 2. Hold the comparison.

Verify access, freshness, aggregation, units and approval independently before using the result. The script uses the supplied fields. Hold for a clean export if a scope field, evidence ID or budget version contains a literal `?` or a Unicode replacement character (U+FFFD). A `calculated` result verifies only the arithmetic. If the tool is unavailable, show the calculation and mark the independent check pending.

## Worked cases

- As of 2027-01-04, actuals A-14 and approved budget B-3 cover entity E-2, account GL-7, December 2026, EUR at scale 2, accrual basis. Actual is -10500 and budget is -10000 minor units. The delta is -500 and the percentage is -5%. The budget owner reviews the driver before assigning a business interpretation.
- Actuals A-15 show 2500 minor units at scale 2 and budget B-4 shows 2500 at scale 3 for the same dimensions on 2027-01-04. Hold the calculation. Ask the finance contact to obtain an authorized budget extract using the same scale.
