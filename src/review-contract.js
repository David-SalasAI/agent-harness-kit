import { createHash } from 'node:crypto';

const packetLimit = 256 * 1024;
const revisionPattern = /^[0-9a-f]{40}$/;
const projectPattern = /^[a-z0-9][a-z0-9._-]*$/i;
const modelPattern = /^claude-(opus|sonnet|haiku)-\d+-\d+(-\d{8})?$/;
const canonicalEfforts = { routine: 'medium', behavior: 'high', critical: 'xhigh' };
const verdictPattern = /(?:^|\n)Verdict: (merge-ready(?: with lows| after fixes)?|not merge-ready)$/;

const requestFields = ['project', 'intent', 'author', 'native', 'screened', 'packet'];
const packetFields = ['base', 'revision', 'brief', 'diff'];
const receiptFields = [
  'accountPinVerified', 'cli', 'authMethod', 'provider', 'subscription', 'status', 'base', 'revision', 'packetSha256',
  'executedModel', 'requestedEffort', 'reportedEffort', 'apiKeySource', 'tools', 'mcpServers',
  'plugins', 'hooksDisableRequested', 'hookEvents', 'findings',
];

// These checks catch obvious disclosures. The owner must still screen the complete packet.
const sensitivePatterns = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[a-z0-9]{30,}|github_pat_[a-z0-9_]{30,}|sk-(?:(?:ant|proj|svcacct)-)?[a-z0-9_-]{20,}|xox[baprs]-[a-z0-9-]{12,})\b/i,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\beyJ[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\b/i,
  /\bBearer\s+[a-z0-9._~+/-]{16,}={0,2}\b/i,
  /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/{}$:@]+:[^\s/{}$@]+@/i,
  /(?<![a-z0-9])(?:api[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|password|secret[_-]?access[_-]?key)\b["']?\s*[:=]\s*(?:"[^"\r\n$]{8,}"|'[^'\r\n$]{8,}'|(?!process\.env\.|os\.environ|import\.meta\.env\.|getenv\()[a-z0-9_.+~:/=-]{8,})/i,
  /\b(?:[a-z]:[\\/]+(?:users|documents and settings)[\\/]+)[^\\/\s"'<>]+/i,
  /(?:^|file:\/\/|[^a-z0-9_/.-])\/(?:(?:mnt\/)?[a-z]\/)?(?:home|users|root)\/[^/\s"'<>]+/i,
  /\b[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})*\.[a-z]{2,63}\b/i,
];

function requireCheck(condition) {
  if (!condition) throw new Error();
}

function record(value) {
  requireCheck(value !== null && typeof value === 'object' && !Array.isArray(value));
  const prototype = Object.getPrototypeOf(value);
  requireCheck(prototype === Object.prototype || prototype === null);
  return value;
}

function ownValue(object, field) {
  const descriptor = Object.getOwnPropertyDescriptor(object, field);
  requireCheck(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'));
  return descriptor.value;
}

function exactFields(value, fields) {
  const object = record(value);
  requireCheck(Reflect.ownKeys(object).length === fields.length);
  return Object.fromEntries(fields.map(field => [field, ownValue(object, field)]));
}

function matches(value, pattern) {
  return typeof value === 'string' && pattern.exec(value)?.[0] === value;
}

function nonblank(value) {
  return typeof value === 'string' && value.isWellFormed() && value.trim().length > 0;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function validateRequest(request, policy) {
  try {
    const { project, intent, author, native, screened, packet: proposedPacket } =
      exactFields(request, requestFields);
    requireCheck(author === 'openai' && native === 'isolation-unavailable-before-dispatch' && screened === true);
    requireCheck(matches(project, projectPattern) && typeof intent === 'string'
      && Object.hasOwn(canonicalEfforts, intent));

    record(policy);
    const projects = record(ownValue(policy, 'projects'));
    ownValue(projects, project);
    const profiles = record(ownValue(policy, 'profiles'));
    const { model, effort } = exactFields(ownValue(profiles, intent), ['model', 'effort']);
    requireCheck(matches(model, modelPattern) && effort === canonicalEfforts[intent]);

    const packet = exactFields(proposedPacket, packetFields);
    const { base, revision, brief, diff } = packet;
    requireCheck(matches(base, revisionPattern) && matches(revision, revisionPattern) && base !== revision);
    requireCheck(nonblank(brief) && nonblank(diff) && brief.length + diff.length <= packetLimit);
    const serialized = JSON.stringify(packet);
    requireCheck(Buffer.byteLength(serialized) <= packetLimit);
    requireCheck(sensitivePatterns.every(pattern => !pattern.test(brief) && !pattern.test(diff)));

    const raw = Buffer.from(serialized);
    return { raw, packet, model, effort, key: sha256(JSON.stringify([project, base, revision])), digest: sha256(raw) };
  } catch {
    throw new Error('Invalid or unscreened review request.');
  }
}

export function validateReceipt(receipt, checked) {
  try {
    const evidence = exactFields(receipt, receiptFields);
    requireCheck(evidence.accountPinVerified === true && evidence.status === 'review-returned' && evidence.cli === '2.1.358'
      && evidence.authMethod === 'claude.ai' && evidence.provider === 'firstParty'
      && evidence.subscription === 'max' && evidence.apiKeySource === 'none');
    requireCheck(evidence.base === checked.packet.base && evidence.revision === checked.packet.revision
      && evidence.packetSha256 === checked.digest);
    requireCheck(evidence.executedModel === checked.model && evidence.requestedEffort === checked.effort
      && (evidence.reportedEffort === null || evidence.reportedEffort === checked.effort));
    requireCheck([evidence.tools, evidence.mcpServers, evidence.plugins]
      .every(value => Array.isArray(value) && Reflect.ownKeys(value).length === 1 && value.length === 0)
      && evidence.hooksDisableRequested === true && evidence.hookEvents === 0);
    requireCheck(nonblank(evidence.findings));
    const verdict = verdictPattern.exec(evidence.findings.trim());
    requireCheck(verdict);
    return verdict[1];
  } catch {
    throw new Error('Invalid isolated review receipt.');
  }
}
