# A voucher that survives a printer failure (`A+` / `C+`)

Imagine returning a damaged lamp at a shop counter. Just as the receipt printer starts humming, the power flickers. The clerk restarts the register and clicks **Retry**. Without careful rules, the customer gets **two store credits for one lamp**.

In this **active project** (`stage: "active"`), reservation search already works. Two tickets remain: issuing exactly one voucher per damaged return, and safely recovering after a printer outage.

## Orchestrator decision

In [voucher.json](voucher.json), one owner approves both tickets together, they share the same rollback boundary, and they fit one session. Under the `delivery-3` adaptive policy, `route.mjs` picks **`A+` (Bundled Issues)** automatically.

The recorded `state`, `interface`, `remote`, and `operations` risks inform mandatory constraints and independent checks. If the owner explicitly wants targeted engineering checklists written right into the builder brief, setting `"override": { "method": "C+", "reason": "Approved guidance on durable credit and uncertain printer effects" }` selects **Targeted Risk Checklist (`C+`)** (legacy alias `C2` is also accepted).

The smaller [catalogue.json](catalogue.json) example also has two settled issues with shared boundaries and selects **`A+`**. If two different owners had to approve them separately, `route.mjs` would automatically fall back to **Safe Split (`A`)** so only the first ready ticket moves forward.

## Builder assignment (`A+` default)

> Preserve reservation search and existing regression checks. Use only synthetic credits and a simulated printer. Never create a second credit for one receipt. Keep the interaction keyboard accessible. Report who may act, what you verified after interruption and any untested limits.
>
> Let a returns clerk complete a damaged-item return across a printer outage.
>
> Issue exactly one durable voucher per damaged-item receipt. Preserve separate legitimate returns.
>
> Recover an interrupted print after restart. Show any uncertainty and safely reprint the original voucher.

## Independent check retained by the reviewer

Before inspecting the code, plan checks from the real counter scenario: interrupt printing *after* the credit is saved, restart, and click retry. Also run a *second, legitimate* return to make sure the fix didn't block valid returns.

| Requirement | Acceptance evidence |
|---|---|
| Existing reservation lookup | Same result on the prior fixture |
| One credit per receipt | Exactly one credit for the damaged item, and a separate credit for a second valid return |
| Safe recovery | After restart, retrying reprints the **original** voucher without adding a second credit |

## If a defect is found

Record the failed revision and exact observation as a linked defect (on GitHub, a native `Bug` with a bounded repair `Task` under the same parent item). Keep the original assignment and append a short correction: *"The retry printed the original number but posted a second credit after restart. Make the original credit authoritative throughout recovery."* Close the defect only after an independent retest proves all three rows above pass.
