# Building Past Prompt #2: A Plain-English Delivery Guide

Most people hit the same surprise when building an app with AI coding tools.

- **Prompt #1** builds a shiny demo in 30 seconds.
- **Prompt #2** tweaks colors, layout, and buttons.
- **Prompt #3** breaks saving, logins, or an existing screen — and **Prompts #4–#10** turn into a frustrating game of whack-a-mole that burns through your allowance.

We call this **The Prompt #3 Wall**. It happens because AI builders are great at writing code, yet they only protect the promises you actually name — and they rarely test how their own code fails when someone refreshes the page, double-clicks a button, or loses Wi-Fi.

This guide shows how to get past Prompt #2 **without needing a computer science degree**.

---

## The 3-Step Loop (Think Like a Homeowner, Not a Programmer)

Think of building software like renovating a kitchen. You do not hand a contractor a sticky note saying *"make it nice"* and move in without an inspection.

```mermaid
flowchart LR
  A["1. Frame the Outcome\n(What must work & never break)"] --> B["2. Build on the Right Model\n(Cheaper helpers for routine work)"]
  B --> C["3. Independent Inspection\n(Fresh reviewer tries to break it)"]
  C -->|"Issue found"| A
```

| Role | Construction analogy | What it does in this kit |
|---|---|---|
| **You / Coordinator** | Homeowner & project manager | Decides what matters, approves scope, and never hands off vague wishes. |
| **Builder (`implementer` / `architect`)** | Contractor | Builds the feature to your agreed outcomes (top model for new designs; mid model for routine work). |
| **Fresh Reviewer (`reviewer` / `runner`)** | Independent city inspector | **Was not paid to build it.** Checks the finished app against your original promises, including realistic mistakes and recovery. |

---

## Which Brief Style Should You Use?

You do not need to remember technical jargon. Answer **three quick questions**:

```mermaid
flowchart TD
  Start["Ready to build or change something?"] --> Q1{"One owner, shared approval & undo,\nready dependencies, fits one session?"}
  Q1 -- "No" --> Split["Safe Split (automatic)\nTake only the first ready item"]
  Q1 -- "Yes" --> Q2{"Is this a brand-new project\nor still being scoped?"}
  Q2 -- "Yes" --> BP["B+ Outcome Brief + Guardrail\n(Default for new projects)"]
  Q2 -- "No (active backlog)" --> Q3{"Explicit override or fixed default\nfor high-stakes risks?"}
  Q3 -- "No (default)" --> AP["A+ Bundled Issues\n(Default for active projects)"]
  Q3 -- "Specific risks" --> CP["C+ Targeted Risk Checklist\n(Explicit override: 1–7 of 8 risks)"]
  Q3 -- "All risks / regulated" --> C["C Full Risk Checklist\n(Explicit override: all 8 risks)"]
```

| Code | Plain-English Name | Best For | What the Builder Receives |
|---|---|---|---|
| **`B+`** | **Outcome Brief + Guardrail** *(new-project default)* | Starting a brand-new app or scoping a major feature before tickets exist. | Plain-English goal, what must stay true, out-of-scope rules, **plus** a 50-word engineering-judgment guardrail. |
| **`A+`** | **Bundled Issues** *(active-project default)* | Active projects with 2+ related tickets that one owner can approve and undo together. | Original ticket wording and parent goal, bundled into one efficient session. |
| **`C+`** | **Targeted Risk Checklist** *(legacy alias `C2`)* | Changes with specific known hazards (e.g., saved data + flaky printer). | Outcome narrative, non-negotiable rules, and **only** the matching risk checklists (1–7 of 8). |
| **`C`** | **Full Risk Checklist** *(explicit override)* | High-stakes or regulated changes where you want maximum upfront scrutiny. | Outcome narrative, non-negotiable rules, and **all 8** risk checklists. |
| `B` | Plain Narrative *(explicit-only)* | When comparing against or omitting the 50-word guardrail. | Plain-English outcome narrative without the guardrail. |
| *(auto)* | **Safe Split** *(internal `A`)* | Automatically triggered when items have different owners, separate undo steps, or only 1 ticket is ready. | Only the **first** independently ready item, keeping everything else safely paused. |

> **Why isn't `A` offered during setup?** Plain one-ticket-at-a-time handoffs are just standard software development. If you want that, you do not need the delivery workflow pack — `route.mjs` keeps Safe Split under the hood solely as an automatic safety net.

---

## Three Concrete Walkthroughs

Every walkthrough runs offline with Node.js 22+ and sample data — no live app, account, or API key required.

1. **Starting a new app (`B+` Outcome Brief + Guardrail):** [examples/greenfield-booking.md](../examples/greenfield-booking.md)
   A studio owner builds a first-version appointment booking app without double-bookings or fake "Saved!" screens.
2. **Fixing an active app (`A+` Bundled Issues / `C+` Targeted Risk Checklist):** [examples/voucher.md](../examples/voucher.md)
   A shop counter printer flickers during a damaged-item return. Clicking *Retry* must reprint the **original** voucher instead of issuing two store credits.
3. **Small routine update (`A+` Bundled Issues):** [examples/catalogue.json](../examples/catalogue.json)
   Two small glossary updates that share one approval and carry zero extra risk.

Try all three right now:

```sh
node skills/delivery-brief/route.mjs plan examples/greenfield-booking.json
node skills/delivery-brief/route.mjs plan examples/voucher.json
node skills/delivery-brief/route.mjs plan examples/catalogue.json
```

See [examples/adoption.md](../examples/adoption.md) for installing the workflow into your own project with `agent-harness-kit`.

---

## What Our Measurements Show (Honest Evidence Summary)

In our first controlled study (*Series 02*, December 2026), we tested **18 complete build-change-recovery lifecycles (54 releases)** on a synthetic equipment-loan back-end service, comparing all six methods side by side with the same standing safety instructions.

### Cost per accepted lifecycle (lower is better)

```mermaid
xychart-beta
  title "Estimated USD per Accepted Lifecycle (Series 02, 3 Repetitions)"
  x-axis ["A (Serial)", "A+ (Bundled)", "B (Narrative)", "B+ (+Guardrail)", "C (All 8)", "C+ (Targeted)"]
  y-axis "USD" 0 --> 3.0
  bar [2.71, 2.00, 1.98, 2.09, 2.51, 2.64]
```

### Total elapsed time per accepted lifecycle (lower is better)

```mermaid
xychart-beta
  title "Elapsed Seconds per Accepted Lifecycle (Series 02, 3 Repetitions)"
  x-axis ["A (Serial)", "A+ (Bundled)", "B (Narrative)", "B+ (+Guardrail)", "C (All 8)", "C+ (Targeted)"]
  y-axis "Seconds" 0 --> 800
  bar [694, 563, 543, 584, 702, 737]
```

| Method | Accepted | Mean Cost (USD) | Mean Time (s) | Key Takeaway |
|---|---:|---:|---:|---|
| **A** *(Serial baseline)* | 3 / 3 | $2.71 | 694 s | Most expensive: paid for 3 separate startup sessions and repeated handoffs. |
| **A+** *(Bundled Issues)* | 3 / 3 | **$2.00** | **563 s** | **Saved 26.2% cost ($0.71) and 18.9% time (131 s)** vs. serial A in every block. |
| **B** *(Plain Narrative)* | 3 / 3 | **$1.98** | **543 s** | Nearly tied with A+ ($0.02 gap, flipped direction between blocks). |
| **B+** *(Outcome Brief + Guardrail)* | 3 / 3 | $2.09 | 584 s | Added $0.11 and 41 s vs. B; zero failures occurred here, so defect prevention wasn't stressed yet. |
| **C** *(Full Risk Checklist)* | 3 / 3 | $2.51 | 702 s | Heavier upfront checklist raised cost/time vs. A+ and B. |
| **C+** *(Targeted Risk Checklist)* | 3 / 3 | $2.64 | 737 s | Lower direct build cost than C, **but** time spent picking topics reversed the saving. |

> **Measured Evidence vs. Practitioner Default**
>
> - **Strongly measured in Series 02:** Bundling related issues (**`A+`**) clearly beat serial one-ticket-at-a-time work (**`A`**) in all 3 repetitions with zero reversals across every scoring sensitivity view.
> - **Practitioner recommendation (not yet proven by greenfield data):** We recommend **`B+` (Outcome Brief + Guardrail)** as the default for **new projects** because greenfield ideas have no tickets yet, and the 50-word guardrail prompts the builder to think about failures and recovery before code exists. In Series 02, every run happened on an already-specified back-end service with 0 failed builds — so `B+`'s protective value on greenfield builds remains an open hypothesis queued for future controlled trials.

### Two Real Lessons From Qualification Testing

1. **The Fractional-Minutes Bug:** During qualification on a booking exercise, two independent AI builders accepted a fractional *minute* value just below a whole minute because the browser rounded it to a whole number before the integer check ran (an ordinary fraction had already been caught by earlier tests). One reviewer caught it, while another approved it — until an independent replay checked the requested operation, mutation history, and saved record and exposed both. *Lesson: verify what actually got requested and saved, not just whether a check passed on rounded input.*
2. **The Green "Exit 0" Skipped Suite:** During testing, a test runner skipped every single test yet still exited with status `0` (success). *Lesson: a "pass" only counts when real checks actually executed.*

---

## Plain-English Glossary

| Term | Everyday meaning |
|---|---|
| **Invariant** | A rule that must **never** break, even during an error or restart (for example: *"one damaged return gets at most one store credit"*). |
| **Rollback** | The undo button for an entire release. If something goes wrong, you can put everything back cleanly to how it worked before. |
| **Independent Review** | A separate fresh session inspecting the finished work against your original promises — like a building inspector who did not build the house. |
| **Safe Split** | Automatically taking only the first ready task when two tasks have different owners, separate approvals, or cannot be undone together. |
| **Receipt** | A fingerprint (`SHA-256`) tying a delivery brief to the exact approved inputs and revision, so an old brief cannot accidentally be sent after requirements change. |
| **Worktree** | A separate working folder of the same project so two helpers never overwrite each other's files at the same time. |
| **Token Budget** | The amount of text an AI tool can read or keep active at once (for example, Antigravity's 20,000-token customization ceiling). |
