# agent-harness-kit repository instructions

This file is the canonical instruction set for AI agents and contributors. `CLAUDE.md` imports it; nothing points back.

## Purpose

agent-harness-kit generates, from one role source and one tier table, each AI coding harness's native subagent files and skills, so that delegated work runs on the best-value model and effort. See the [README](README.md). The design is recorded in [docs/DESIGN.md](docs/DESIGN.md) and is the reference for later changes; update it together with the code.

## Layout

| Path | Contents |
|---|---|
| `roles/<name>.md` | Role sources: restricted front matter (`name`, `description`, `tier`, `effort`, `<harness>-<key>`) and the instructions |
| `tiers/defaults.json` | The only place model IDs live: tier and effort mappings per harness |
| `catalog.json` | Built-in installation pack catalog (`routing`, `delivery`, `memory`, `utilities`) and `defaultPacks` |
| `skills/<name>/SKILL.md` | Skills installed into every harness via `catalog.json` (`agent-delegation`, `cross-harness-memory`, `delivery-brief`, `engineering-handoffs`, `research-and-documents`, `youtube-transcript`); keep each description short (Antigravity's customization budget) |
| `src/adapters/` | One module per harness (Claude Code, Codex, Copilot, Antigravity, Hermes Agent, Freehand), plus the registry and the adapter interface (`index.js`) |
| `src/source.js` | Unified source resolution: built-in pack selection, opt-in `<source>/source.json` skill inheritance, canonical `sourceDigest`, and per-origin ephemeral checks |
| `src/ownership.js` | The safety rules: what the kit may overwrite or remove, including leftovers in its staging folder |
| `src/roles.js`, `src/tiers.js`, `src/paths.js` | Parsing and validation of roles, settings, locations and overrides |
| `src/files.js`, `src/errors.js` | Walking folders without following links, SHA-256 manifests of skill copies; the usage error type |
| `src/instructions.js`, `src/memory.js`, `src/doctor.js` | User-scope global instruction pointer sync (`@`-import for Claude, symlinks for Codex/Copilot/Antigravity/Freehand) and read-only `doctor` diagnostics (pointers, hooks, budgets, repo loops, Markdown memory stores, Claude auto-memory hygiene, and silent-when-unused MCP split-brain) |
| `src/hooks.js` | User-scope hooks from `<source>/hooks/<harness>/`: links them and registers them in the harness's own settings file, changing only the kit's entries (Freehand; the built-in source ships none) |
| `src/plan.js`, `src/apply.js`, `src/cli.js` | Planner (changes nothing), executor, command line (`plan`, `apply`, `uninstall`, `doctor`) |
| `bin/agent-harness-kit.js` | The executable (`harness-kit` and `agent-harness-kit`) |
| `examples/` | Worked synthetic examples for `delivery-brief` |
| `test/` | `node:test` behaviour tests (`kit.test.js`, `adapters.test.js`, `freehand.test.js`, `instructions-doctor.test.js`, `guidance.test.js`, `route.test.mjs`, `source-and-packs.test.js`, `memory-doctor.test.js`); run `npm test` |
| `.github/workflows/test.yml` | CI: `npm test` on Linux, macOS and Windows with Node.js 22, 24 and 26 |
| `docs/` | `DESIGN.md`, `DELIVERY-GUIDE.md`, `SKILL-INHERITANCE.md`, and `PROJECT-BOOTSTRAP-PROMPT.md` |

Node.js 22 or later (CI tests 22, 24 and 26 on Linux, macOS and Windows), ES modules, no runtime dependencies. Tests and manual runs always pass `--home <scratch folder>`; never run the tool against a real home folder while developing.

## Principles

- Roles map to tiers (light, mid, top, harness-chosen); harness adapters map tiers to model IDs. Never hard-code a model ID outside an adapter's tier table.
- The user's explicit model or effort instruction always takes precedence over roles and defaults.
- Installation is plan-only by default and applies only when asked. It never modifies or deletes a file it did not generate, and it identifies its own files by an exact marker.
- Windows, macOS and Linux are first-class. Use symlinks where the platform allows and say plainly when it does not.
- Content stays neutral and portable: no personal, company, customer or project names, no secrets, no machine-specific paths.
- Document only behaviour that has been verified against the harness's current documentation or a real run, and cite the source and date.

## Changes

- Track work in this repository's GitHub issues under the Epic → Feature → PBI → Task hierarchy, and reference the issue in every commit and pull request.
- Test behaviour, not implementation: generation per harness, the safety rules (a test must fail when a rule is removed), and failure handling.
- Get an independent review for consequential changes. Give the reviewer the intended behaviour and the diff, not the reasoning that produced it.
- Credit ideas borrowed from other projects in the README; copy no code without checking its license.
