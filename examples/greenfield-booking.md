# Starting a new app without hitting the "Prompt #3 Wall" (`B+`)

A small studio owner wants to build a simple appointment-booking app using an AI coding tool. There are **no tickets or existing codebase yet** — just an idea and a list of things that must not go wrong.

This walkthrough shows the difference between a vague prompt and an **Outcome Brief + Guardrail (`B+`)**, the default method `agent-harness-kit` uses when starting or scoping a new project (`stage: "new"`).

## Compare the two ways to start

| Vague Prompt (leads to the Prompt #3 Wall) | Outcome Brief + Guardrail (`B+`) |
|---|---|
| *"Build me a clean booking app with calendar slots, confirmations, and cancel buttons."* | Names **who** uses it, **what** must stay true (no double-booking, no fake confirmation on error), **what** stays out of scope (no live payments/emails), and appends the 50-word engineering-judgment guardrail. |
| **Prompt #1:** Looks great! **Prompt #2:** Nice colors! **Prompt #3:** Refreshing the page submits twice, and clicking "Book" twice reserves the same slot twice. **Prompts #4–#10:** Endless fix-it loops. | The builder thinks about failure, recovery, and simplicity *before* writing code, and a separate inspector tries to double-book the slot before you ever see "done." |

## See `route.mjs` pick `B+` automatically

From the repository root (Node.js 22+):

```sh
node skills/delivery-brief/route.mjs plan examples/greenfield-booking.json
```

Because `stage` is `"new"` and the policy default is `adaptive`, the decision selects **`B+` (Outcome Brief + Guardrail)** automatically and returns a `receipt`.

To inspect the exact brief the builder receives:

```powershell
$decision = node skills/delivery-brief/route.mjs plan examples/greenfield-booking.json | ConvertFrom-Json
node skills/delivery-brief/route.mjs brief examples/greenfield-booking.json $decision.receipt
```

## Independent checks (before calling it ready)

Have a fresh reviewer (or test script) check the finished app against the original promises:

| Promise | How to test it like a real visitor |
|---|---|
| No double-booking | Open two browser tabs, try to book the same 10:00 AM slot in both. Exactly one succeeds; the other shows a clear message and offers another time. |
| Honest failure handling | Turn off the save step (or simulate an error) and submit. The app must NOT say "Booked!" and must let the visitor retry safely. |
| Cancel frees the slot | Cancel a confirmed booking, refresh the page, and confirm the slot appears as open again. |
| Phone & keyboard usability | Complete and cancel a booking using only the keyboard (Tab / Enter) and on a narrow phone-sized window. |

## What happens next?

Once version 1 is live and you start tracking changes as issues or tasks, switch `stage` to `"active"`. `agent-harness-kit` automatically shifts to **`A+` (Bundled Issues)** for related changes that can be approved and rolled back together.
