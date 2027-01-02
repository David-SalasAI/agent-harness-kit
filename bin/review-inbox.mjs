// This command never starts a reviewer. The owner runs the operator separately.
import { setTimeout as delay } from 'node:timers/promises';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { inbox, jsonFile } from '../src/review-inbox.js';

try {
  const { homedir } = userInfo();
  const dir = join(homedir, '.local', 'share', 'agent-harness-kit', 'review');
  const policy = jsonFile(join(dir, 'policy.json'));
  if (policy.host !== hostname() || policy.home !== homedir) throw new Error();
  const box = inbox(join(dir, 'inbox'), policy);
  const [action, project, intent, file, ...flags] = process.argv.slice(2);
  if (action === 'cancel' && process.argv.length === 4) {
    console.log(JSON.stringify(box.cancel(project)));
  } else if (action === 'status' && (process.argv.length === 4 || (process.argv.length === 5 && intent === '--wait'))) {
    let result = box.status(project);
    for (let i = 0; intent === '--wait' && i < 30 && ['queued', 'pending'].includes(result.state); i++) {
      await delay(3000);
      result = box.status(project);
    }
    console.log(JSON.stringify(result));
  } else if (action === 'submit' && policy.enabled === true &&
      flags.join(' ') === '--screened --openai --native-isolation-only' && flags.length === 3) {
    const packet = jsonFile(file, 256 * 1024);
    console.log(JSON.stringify(box.submit({ project, intent, author: 'openai',
      native: 'isolation-unavailable-before-dispatch', screened: true, packet })));
  } else {
    throw new Error();
  }
} catch {
  console.error('Review held. Check local authorization, screening, packet and existing candidate state. Do not retry a pending dispatch.');
  process.exitCode = 1;
}
