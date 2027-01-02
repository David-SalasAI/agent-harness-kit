import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function readSkill(name) {
  return readFileSync(new URL(`../skills/${name}/SKILL.md`, import.meta.url), 'utf8');
}

for (const name of ['agent-delegation', 'adversarial-review']) {
  test(`${name} gives the original parent a decision before dispatch`, () => {
    const guidance = readSkill(name);
    assert.match(guidance, /original parent/i);
    assert.match(guidance, /before dispatch/i);
    assert.match(guidance, /native T3 eligibility/i);
    assert.match(guidance, /OpenAI-led work/i);
    assert.match(guidance, /isolation is the sole gap/i);
    assert.match(guidance, /failed.*pending.*(?:never qualifies|ineligible)/i);
    assert.match(guidance, /candidate in draft.*permitted checks/i);
    assert.match(guidance, /screened JSON packet.*`brief`.*`diff`.*`base`.*`revision`/);
    assert.match(guidance, /Claude-led restricted work, hold.*verified isolated Codex route/i);
    assert.match(guidance, /Claude self-review cannot clear it/i);
  });

  test(`${name} preserves authority and receipt checks for an inbox handoff`, () => {
    const guidance = readSkill(name);
    assert.match(guidance, /explicit standing scoped permission.*local.*host.*account.*screened material/i);
    assert.match(guidance, /T3 parent never calls.*or starts the worker/i);
    assert.match(guidance, /retain the packet privately.*precise blocker/i);
    assert.match(guidance, /without (?:asking the user to choose between draft and waiver|a draft-versus-waiver prompt)/i);
    assert.match(guidance, /docs\/T3-SETUP\.md#review-inbox/);
    assert.match(guidance, /receipt against.*packet digest.*base.*(?:head|revision).*model.*effort.*controls/i);
    assert.match(guidance, /the candidate still has that base and head/i);
    assert.match(guidance, /verify (?:the )?findings/i);
    assert.match(guidance, /(?:never merges.*automatically|cannot trigger an automatic merge)/i);
  });
}

test('the delegation skill uses the installed inbox client for file submission and status', () => {
  const guidance = readSkill('agent-delegation');
  assert.ok(guidance.includes('node <installed>/bin/review-inbox.mjs submit PROJECT INTENT PACKET --screened --openai --native-isolation-only'));
  assert.match(guidance, /to write the handoff file only/i);
  assert.ok(guidance.includes('node <installed>/bin/review-inbox.mjs status KEY'));
});
