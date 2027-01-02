// Local planning only. No provider discovery, file reads or inference.
import { realpathSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const profiles = {
  routine: { tier: 'mid', effort: 'medium' },
  behavior: { tier: 'top', effort: 'high' },
  critical: { tier: 'top', effort: 'max' },
};

export function planReview(authorLab, intent, access) {
  if (!['openai', 'anthropic'].includes(authorLab)) throw new Error('Verify the author lab and select an independent approved lab.');
  if (!Object.hasOwn(profiles, intent)) throw new Error('Select routine, behavior or critical.');
  if (!['scoped', 'restricted'].includes(access)) throw new Error('Select scoped or restricted access.');
  return {
    authorLab, targetId: authorLab === 'openai' ? 'claude' : 'codex',
    intent, mode: intent === 'routine' ? 'independent' : 'adversarial',
    ...profiles[intent], access, required: true,
  };
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    if (process.argv.length !== 5) throw new Error('Usage: node route.mjs AUTHOR_LAB INTENT ACCESS');
    console.log(JSON.stringify(planReview(...process.argv.slice(2))));
  } catch (error) {
    console.error('Review pending.', error.message);
    process.exitCode = 2;
  }
}
