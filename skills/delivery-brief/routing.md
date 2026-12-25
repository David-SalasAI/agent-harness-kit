# Choosing how to frame an approved change

Pick the smallest group that can deliver a useful, safely reversible outcome. Labels like epic, feature, or ticket count never prove a group is safe to bundle. Work can share one assignment only when one owner can approve it, the same access applies, dependencies are ready, the whole change can be rolled back together, and one session is realistic.

## Methods (plain-English names first)

Policy `delivery-3` uses **adaptive** routing by default:

| Code | Plain-English name | When used by default | What the builder receives after common obligations |
|---|---|---|---|
| **`B+`** | **Outcome Brief + Guardrail** | Starting or scoping a **new project** (`stage: "new"`) | Approved outcome narrative + the exact 50-word engineering-judgment guardrail in [guidance.json](guidance.json) |
| **`A+`** | **Bundled Issues** | **Active project** (`stage: "active"`) with 2+ related issues sharing boundaries | Approved parent context and original issue snapshots in order |
| **`C`** | **Full Risk Checklist** | Explicit choice for high-stakes or regulated changes | Outcome narrative, invariants, and **all 8** engineering risk checklists |
| **`C+`** *(alias `C2`)* | **Targeted Risk Checklist** | Explicit choice when specific risks apply | Outcome narrative, invariants, and **only the supported subset** (1–7 of 8) of risk checklists |
| `B` | Plain Narrative | Explicit choice when omitting the 50-word guardrail | Approved outcome narrative without the guardrail |
| *(internal `A`)* | **Safe Split** | Automatic fallback when boundaries don't match or only 1 issue is ready | Scoped parent context and the **first** independently ready issue only |

> `A` (Safe Split) is intentionally **not** a selectable install default — it runs automatically inside `route.mjs` whenever a group cannot safely be combined or contains only a single active issue.

## Decision order

1. Resolve authority, conflicting requirements, unavailable inputs, and open defects first.
2. Check all five group boundaries (`oneOwner`, `jointApproval`, `jointRollback`, `dependenciesReady`, `fitsSession`). Any `false` forces **Safe Split (`A`)** for multi-item groups (requiring `firstReady: true`) or **hold** for single items. Overrides cannot bypass separate boundaries.
3. Under `--default-method adaptive` (default):
   - `stage: "new"` proposes **`B+`** (Outcome Brief + Guardrail).
   - `stage: "active"` proposes **`A+`** (Bundled Issues) for 2+ items, or automatic **`A`** (Safe Split) for 1 item.
4. Under a fixed `--default-method` (`A+`, `B+`, `C`, or `C+`), that method is proposed whenever boundaries allow.
5. An explicit `override: { method, reason }` replaces the proposed method (legacy `"C2"` is normalized to `"C+"` inside `route.mjs` only; use `"C+"` for `agent-harness-kit --delivery-method` and `config.json`). `C+` requires between 1 and 7 of the 8 risk topics to be non-`false`.

## Input for one decision

Create a plain JSON object outside the builder checkout. Keep hidden tests, credentials, and unrelated tickets out of it.

| Field | Meaning |
|---|---|
| `mode` | Must be `"delivery"`. `"study"` and `"repair"` hold. |
| `stage` | Optional: `"new"` (new project or major scoping) or `"active"` (default: existing backlog). |
| `revision`, `approved` | Latest accepted base identifier and explicit confirmation (`true`) of scope authority. |
| `common` | Rules every builder must see: behavior to preserve, public contracts, prohibitions, and handback expectations. |
| `parent`, `items` | Parent goal and ordered array of distinct `{ id, text }` snapshots. |
| `group` | Five explicit booleans: `oneOwner`, `jointApproval`, `jointRollback`, `dependenciesReady`, `fitsSession`. |
| `firstReady` | Required `true` when Safe Split releases only the first item. |
| `design` | `"settled"` or `"open"`. |
| `risks` | All 8 keys (`authority`, `state`, `interface`, `upgrade`, `remote`, `operations`, `capacity`, `infrastructure`): `false` or a short evidence string. |
| `narrative` | Required for `B`, `B+`, `C`, `C+`: `{ text, covers }` matching every issue ID in order. |
| `invariants` | Required for `C` and `C+`: rules that must always remain true. |
| `override` | Optional `{ method, reason }`. Legacy `"C2"` maps to `"C+"` in `route.mjs` (use `"C+"` for `--delivery-method` and `config.json`). |

## Plan and render one assignment

Run from the skill folder (or pass the full path to `route.mjs`). Use `-` in place of the file to read UTF-8 from standard input.

```sh
node route.mjs plan /path/to/unit.json
node route.mjs brief /path/to/unit.json <receipt>

# With a fixed default method (pass the same --default-method to both plan and brief):
node route.mjs --default-method B+ plan /path/to/unit.json
node route.mjs --default-method B+ brief /path/to/unit.json <receipt>
```

Keep the JSON plan and its `receipt` with the coordinator. Forward **only** the UTF-8 output of a successful `brief` command to the builder. Legacy alias `C2` is accepted by `route.mjs` and normalized to `C+` (use `C+` with `--delivery-method` and `config.json`). Exit `2` from `plan` means **hold**; exit `1` means an invocation, input, or option error. A matching receipt checks consistency only and never grants merge or deployment authority.
