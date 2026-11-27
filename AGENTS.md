# agent-routing-kit repository instructions

This file is the canonical instruction set for AI agents and contributors. `CLAUDE.md` imports it; nothing points back.

## Purpose

agent-routing-kit generates, from one role source and one tier table, each AI coding harness's native subagent files and skills, so that delegated work runs on the best-value model and effort. See the [README](README.md). The design, once recorded, lives in `docs/DESIGN.md` and is the reference for later changes.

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
