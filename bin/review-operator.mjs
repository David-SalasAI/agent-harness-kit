// Run independently as the authorized desktop user. No server ports, SSH,
// repository scripts, model selection from packets or Git writes.
import { spawnSync } from 'node:child_process';
import { hostname, userInfo } from 'node:os';
import { existsSync, realpathSync, readFileSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { operatorMs } from './isolated-claude-review.mjs';
import { inbox, jsonFile } from '../src/review-inbox.js';

function guard(value) {
  if (!value) throw new Error('Review operator held.');
}

function output(exe, args, options = {}) {
  const result = spawnSync(exe, args, { windowsHide: true, encoding: 'utf8',
    timeout: 30000, maxBuffer: 8 * 1024 * 1024, killSignal: 'SIGKILL', ...options });
  if (result.status !== 0 && result.stdout) {
    // The helper can return a checked finding together with a cleanup hold.
    const held = JSON.parse(result.stdout);
    if (held.status === 'held-for-cleanup') {
      throw Object.assign(new Error('Cleanup held.'), { cleanupReceipt: held });
    }
  }
  guard(!result.error && result.status === 0);
  return result.stdout.trim();
}

// Require the approved primary path, local origin/main base and a named checkout at the candidate.
// The parent must also verify the live remote PR before and after review.
export function currentCheckout(project, packet, git) {
  const { root, origin } = project;
  guard(isAbsolute(root) && realpathSync(root) === resolve(root));
  const binding = join(root, '.workflow', 'binding.json');
  if (!lstatSync(binding).isFile() || realpathSync(binding) !== binding ||
      createHash('sha256').update(readFileSync(binding)).digest('hex') !== project.binding) return false;
  const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'HOME', 'USERPROFILE', 'PATH', 'LANG']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const read = (...args) => output(git, ['--no-pager', '--no-optional-locks', '--no-replace-objects',
    '-C', root, ...args], { env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' } });
  if (read('remote', 'get-url', 'origin') !== origin ||
      realpathSync.native(read('rev-parse', '--show-toplevel')) !== realpathSync.native(root) ||
      read('rev-parse', '--verify', 'refs/remotes/origin/main') !== packet.base ||
      read('merge-base', packet.base, packet.revision) !== packet.base) return false;
  return read('worktree', 'list', '--porcelain', '-z').split('\0\0').some(record => {
    const lines = record.split('\0');
    return lines.includes('HEAD ' + packet.revision) && lines.some(line => line.startsWith('branch refs/heads/'))
      && !lines.some(line => line.startsWith('prunable'));
  });
}

export function operate(dir, { host, home, load = jsonFile, run = output }) {
  const config = join(dir, 'policy.json');
  const policy = load(config);
  guard(policy.enabled === true && policy.host === host && policy.home === home &&
    typeof policy.account === 'string' && /^[a-f0-9]{64}$/.test(policy.account) &&
    isAbsolute(policy.git) && realpathSync(policy.git) === policy.git);
  const box = inbox(join(dir, 'inbox'), policy);
  const stillApproved = () => {
    if (JSON.stringify(load(config)) !== JSON.stringify(policy)) {
      throw Object.assign(new Error('Policy changed.'), { policyChanged: true });
    }
  };
  const current = (project, packet) => {
    stillApproved();
    return currentCheckout(policy.projects[project], packet, policy.git);
  };
  const helperCall = (args, raw) => {
    stillApproved();
    const helper = join(dir, 'bin', 'isolated-claude-review.mjs');
    const result = run(process.execPath, [helper, ...args], {
      cwd: dir, input: raw, timeout: operatorMs,
      env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', HARNESS_REVIEW_ACCOUNT: policy.account },
    });
    return JSON.parse(result);
  };
  const invoke = ({ raw, model, effort }) => helperCall(['--review', model, effort], raw);
  const waiting = box.queued();
  if (!waiting.length) return;
  const auth = helperCall(['--check']);
  guard(auth.status === 'preflight-only' && auth.accountPinVerified === true &&
    auth.subscription === 'max' && auth.authMethod === 'claude.ai' && auth.provider === 'firstParty');
  stillApproved();
  // One claim per run. A failed preflight leaves the whole queue untouched.
  let invalid = false;
  for (const key of waiting) {
    try {
      box.process(key, { current, invoke });
      return;
    } catch {
      invalid = true;
      if (existsSync(join(dir, 'inbox', key, 'claimed'))) break;
    }
  }
  guard(!invalid);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const { homedir: home } = userInfo();
    const dir = join(home, '.local', 'share', 'agent-harness-kit', 'review');
    guard(process.argv.length === 3 && process.argv[2] === '--once' &&
      realpathSync(process.argv[1]) === join(dir, 'bin', 'review-operator.mjs'));
    operate(dir, { host: hostname(), home });
  } catch {
    console.error('Review operator held. Check local policy, installation and inbox.');
    process.exitCode = 1;
  }
}
