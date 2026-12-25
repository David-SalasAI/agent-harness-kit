# Adopt delivery workflows in a project

Use `agent-harness-kit` directly — no separate installer is required. Requires Node.js 22 or later with zero runtime dependencies.

## 1. Preview and install into a project (or your user home)

Always run `plan` first to inspect every file before writing anything:

```sh
node bin/agent-harness-kit.js plan --scope project --project /path/to/your-repo --packs routing,delivery --harness codex
```

Approve the plan, then run the same command with `apply`:

```sh
node bin/agent-harness-kit.js apply --scope project --project /path/to/your-repo --packs routing,delivery --harness codex
node bin/agent-harness-kit.js plan --scope project --project /path/to/your-repo --packs routing,delivery --harness codex
```

Swap `--harness codex` for `claude`, `copilot`, or `antigravity` (or omit `--scope project` to install at user scope, which also supports `hermes`). Run `doctor` anytime to verify pointers, skill health, and Antigravity's 20,000-token startup ceiling:

```sh
node bin/agent-harness-kit.js doctor --repo-roots /path/to/your-workspace
```

## 2. Choose your default delivery style

The `delivery-brief` skill uses **adaptive** routing by default:

- **`B+` (Outcome Brief + Guardrail)** when starting or scoping a new project (`stage: "new"`).
- **`A+` (Bundled Issues)** for active backlogs (`stage: "active"`) when related items share approval and rollback.
- Automatic **Safe Split** when items cannot safely share one boundary.

To preview a different fixed default (`A+`, `B+`, `C`, or `C+`):

```sh
node bin/agent-harness-kit.js plan --delivery-method B+
```

## 3. Try the walkthrough examples

From the repository root:

```sh
node skills/delivery-brief/route.mjs plan examples/greenfield-booking.json
node skills/delivery-brief/route.mjs plan examples/voucher.json
node skills/delivery-brief/route.mjs plan examples/catalogue.json
```

See [docs/DELIVERY-GUIDE.md](../docs/DELIVERY-GUIDE.md) for plain-English explanations, diagrams, and the honest evidence summary behind each choice.
