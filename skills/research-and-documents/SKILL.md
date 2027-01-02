---
name: research-and-documents
description: Delegation and quality checks for research, analysis, documentation and presentations. Use when researching across sources, comparing options, drafting or revising documents, specifications or decks, and when reviewing them before they reach the user or stakeholders.
---

# Research and documents

`agent-delegation` decides the role and tier. This skill covers how research and writing are split and checked.

## Split the work

| Work | Who |
|---|---|
| Fetch a known page, list files, extract a table | `runner` |
| Search and read sources, inventories, compare documentation, first drafts of sections | `researcher`: one question per agent, in parallel when the questions are independent |
| Framing, synthesis, recommendations, final wording, anything the user will decide on | main session |
| Every draft or deliverable, including research, recommendations and presentations | Cross-lab `reviewer` via `adversarial-review` |

## Research brief

- The question, what the answer is for, its scope and exclusions, and what is already known, so it is not researched again.
- The sources to prefer (official documentation, primary data, repository files) and the date the answer must be current to.
- The rules: cite the URL or file, with the page date or revision, for every claim; say "not documented" rather than guess; mark observed versus inferred. Keep personal, company and customer names out of external searches.
- The output shape and length, for example "a table, under 600 words".

## Using what comes back

A subagent's findings are evidence, not conclusions. Check a claim against its source before it changes a recommendation. Resolve conflicts between agents yourself.

- **When documentation conflicts with observation, verify live.** Run the command or open the page; documentation can be stale or describe another version.
- **A matching number is not evidence of a cause** until the alternative explanations are ruled out. Name the alternatives, say how each was excluded, and keep the claim as a hypothesis until then.
- **Mark unknowns as unknown.** Do not fill a gap with a plausible guess; say what is missing and how to find out.
- Keep proposals, approved direction and implemented behaviour distinct.

## Checks for written work

- Every claim traces to a source; every number cites its source, filters, period and units.
- Links resolve; names, identifiers and labels are consistent across the document and with the repository's registers; provisional items are labelled as such.
- Every item the task requires is present.
- The diff has been read for secrets and confidential material.
- The repository's own documentation checks pass before the work is called done.

## Presentations and pages

Check the audience's decision or takeaway, the evidence behind each claim, and the rendered result, not just the source. Exercise the navigation and interactions the audience will use. A reviewer gets the audience, the intended takeaway and the rendered output, not the drafting history.

## Long research

Split by question, not by source. Use the context-budget checkpoints from `agent-delegation`: ask each researcher to start nothing new at about 120k tokens, finish the item in hand and report at about 150k, and stop at about 200k, handing back what it found and what remains. Synthesize on the main session, and send follow-up questions to a fresh agent with the earlier findings quoted.
