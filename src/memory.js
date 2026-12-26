// Read-only audits for Markdown-only shared memory stores, Claude Code auto-memory folders, and MCP MEMORY_FILE_PATH split-brain.
// Never returns raw file contents or unrelated environment variables — metadata, counts, paths, and validation findings only.
import fs from 'node:fs';
import path from 'node:path';
import { inspect, isInside, realPath } from './ownership.js';

export const MEMORY_LINE_WARN = 150;
export const CLAUDE_MEMORY_FILES_WARN = 10;
export const VALID_MEMORY_TYPES = ['decision', 'gotcha', 'preference', 'reference'];

function estimateTokens(bytes) {
  return Math.ceil(bytes / 4);
}

function isRegularTarget(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

function stripBom(raw) {
  return raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
}

function countLines(raw) {
  if (raw.length === 0) return 0;
  const normalized = stripBom(raw).replace(/\r\n?/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  return trimmed.length === 0 ? 0 : trimmed.split('\n').length;
}

function isValidIsoDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/** Parses restricted `---` key: value frontmatter for a Markdown memory topic file. */
export function parseMemoryFrontmatter(raw) {
  const normalized = stripBom(raw).replace(/\r\n?/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  if (!match) {
    return { ok: false, fields: Object.create(null), errors: ['missing frontmatter block (expected --- header)'] };
  }
  const fields = Object.create(null);
  const errors = [];
  const fmLines = match[1].split('\n');
  for (let idx = 0; idx < fmLines.length; idx += 1) {
    const lineNo = idx + 2;
    const trimmed = fmLines[idx].trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) {
      errors.push(`malformed frontmatter at line ${lineNo}`);
      continue;
    }
    const key = trimmed.slice(0, colon).trim();
    const value = trimmed.slice(colon + 1).trim();
    if (Object.hasOwn(fields, key)) {
      errors.push(`duplicate frontmatter key at line ${lineNo}`);
      continue;
    }
    fields[key] = value;
  }
  if (!fields.name) errors.push('missing or empty "name"');
  if (!fields.type) errors.push('missing "type"');
  else if (!VALID_MEMORY_TYPES.includes(fields.type)) {
    errors.push(`invalid "type" (expected ${VALID_MEMORY_TYPES.join(' | ')})`);
  }
  if (!fields.updated) errors.push('missing "updated"');
  else if (!isValidIsoDate(fields.updated)) {
    errors.push('invalid "updated" date (expected valid YYYY-MM-DD)');
  }
  return { ok: errors.length === 0, fields, errors };
}

function stripFencedCodeBlocks(raw) {
  const lines = stripBom(raw).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let fenceChar = null;
  let fenceLen = 0;
  for (const line of lines) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!fenceChar && m) {
      const rest = line.slice(m[0].length);
      if (m[1][0] === '`' && rest.includes('`')) {
        out.push(line);
        continue;
      }
      fenceChar = m[1][0];
      fenceLen = m[1].length;
      continue;
    }
    if (fenceChar) {
      if (m && m[1][0] === fenceChar && m[1].length >= fenceLen && /^[ \t]*$/.test(line.slice(m[0].length))) {
        fenceChar = null;
        fenceLen = 0;
        out.push('');
      }
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

function stripInlineCode(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      out += text[i];
      i += 1;
      continue;
    }
    // Count preceding backslashes: an odd count escapes this opening backtick in CommonMark.
    let bs = 0;
    for (let k = i - 1; k >= 0 && text[k] === '\\'; k -= 1) bs += 1;
    if (bs % 2 === 1) {
      out += '`';
      i += 1;
      continue;
    }
    let runEnd = i;
    while (runEnd < text.length && text[runEnd] === '`') runEnd += 1;
    const fenceLen = runEnd - i;
    let search = runEnd;
    let closed = false;
    while (search < text.length) {
      const next = text.indexOf('`', search);
      if (next === -1) break;
      let nextEnd = next;
      while (nextEnd < text.length && text[nextEnd] === '`') nextEnd += 1;
      if (nextEnd - next === fenceLen) {
        i = nextEnd;
        closed = true;
        break;
      }
      search = nextEnd;
    }
    if (!closed) {
      out += text.slice(i, runEnd);
      i = runEnd;
    }
  }
  return out;
}

function extractRelativeLinks(raw) {
  const fencedStripped = stripFencedCodeBlocks(raw);
  const body = fencedStripped.split(/(\n[ \t]*\n)/).map((part, idx) => (idx % 2 === 0 ? stripInlineCode(part) : part)).join('');
  const links = [];
  let i = 0;
  while (i < body.length) {
    const open = body.indexOf('](', i);
    if (open === -1) break;
    let pos = open + 2;
    while (pos < body.length && (body[pos] === ' ' || body[pos] === '\t')) pos += 1;
    let target = '';
    if (body[pos] === '<') {
      const closeAngle = body.indexOf('>', pos + 1);
      if (closeAngle === -1 || body.slice(pos + 1, closeAngle).includes('\n')) {
        i = pos + 1;
        continue;
      }
      const restMatch = /^[ \t]*(?:(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')[ \t]*)?\)/.exec(body.slice(closeAngle + 1));
      if (!restMatch) {
        i = closeAngle + 1;
        continue;
      }
      target = body.slice(pos + 1, closeAngle).trim();
      i = closeAngle + 1 + restMatch[0].length;
    } else {
      let depth = 0;
      const start = pos;
      while (pos < body.length) {
        const ch = body[pos];
        if (ch === '\n') break;
        if (ch === '(') depth += 1;
        else if (ch === ')') {
          if (depth === 0) break;
          depth -= 1;
        }
        pos += 1;
      }
      if (body[pos] !== ')') {
        i = start;
        continue;
      }
      target = body.slice(start, pos).trim();
      i = pos + 1;
      const titleMatch = /^(\S+)\s+["']/.exec(target);
      if (titleMatch) target = titleMatch[1];
    }
    if (!target) continue;
    // Treat single-letter Windows drive paths (C:\... or C:/...) as local paths, not URI schemes.
    const isWinAbs = /^[a-z]:[\\/]/i.test(target);
    if (!isWinAbs && /^(?:[a-z][a-z0-9+.-]+:|#|\/\/)/i.test(target)) continue;
    const clean = target.split('#')[0].split('?')[0];
    if (!clean) continue;
    links.push(clean);
  }
  return links;
}

function resolveGitInfoExclude(repoDir) {
  const gitPath = path.join(repoDir, '.git');
  const gitStat = inspect(gitPath);
  if (gitStat === null || gitStat === undefined) return { isGit: false, excludeFile: null };
  if (gitStat.isDirectory()) {
    return { isGit: true, excludeFile: path.join(gitPath, 'info', 'exclude') };
  }
  if (!gitStat.isFile()) return { isGit: true, excludeFile: null };
  // Linked Git worktree or submodule: `.git` is a file containing `gitdir: <path>`.
  try {
    const content = fs.readFileSync(gitPath, 'utf8');
    const m = /^gitdir:\s*(.+)$/m.exec(content.replace(/\r\n?/g, '\n'));
    if (!m) return { isGit: true, excludeFile: null };
    let gitDir = path.resolve(repoDir, m[1].trim());
    const commondirFile = path.join(gitDir, 'commondir');
    if (isRegularTarget(commondirFile)) {
      const commonRel = fs.readFileSync(commondirFile, 'utf8').trim();
      if (commonRel) gitDir = path.resolve(gitDir, commonRel);
    }
    return { isGit: true, excludeFile: path.join(gitDir, 'info', 'exclude') };
  } catch {
    return { isGit: true, excludeFile: null };
  }
}

function parseIgnorePattern(raw) {
  let s = raw.replaceAll('\\', '/').replace(/^\.\//, '');
  const rootAnchored = s.startsWith('/') || s.slice(0, -1).includes('/');
  s = s.replace(/^\//, '').replace(/\/+$/, '');
  return { norm: s, rootAnchored };
}

function matchIgnoreRule(norm) {
  if (
    norm === '.local'
    || norm === '.local/*'
    || norm === '.local/**'
    || norm === '.local/memory'
    || norm === '.local/memory/*'
    || norm === '.local/memory/**'
    || norm === '**/.local'
    || norm === '**/.local/*'
    || norm === '**/.local/**'
    || norm === '**/.local/memory'
    || norm === '**/.local/memory/*'
    || norm === '**/.local/memory/**'
  ) {
    return 'dir';
  }
  if (norm === '.local/memory/MEMORY.md' || norm === '**/.local/memory/MEMORY.md') {
    return 'file';
  }
  return null;
}

function isNegationExposingLocalMemory(norm, rootAnchored) {
  if (
    norm === '.local/memory'
    || norm.startsWith('.local/memory/')
    || norm === '.local/**/*'
    || norm.startsWith('.local/**/')
    || norm === '**/.local/memory'
    || norm.startsWith('**/.local/memory/')
    || norm === '**/.local/**/*'
    || norm.startsWith('**/.local/**/')
    || norm === '.local/*.md'
    || norm === '.local/**/*.md'
    || norm === '**/.local/*.md'
    || norm === '**/.local/**/*.md'
    || norm === '**/*.md'
    || norm === '**/MEMORY.md'
    || norm === '**/*'
    || norm === '**'
  ) {
    return true;
  }
  if (!rootAnchored && (norm === '*.md' || norm === '*' || norm === 'MEMORY.md')) {
    return true;
  }
  return false;
}

function gitIgnoreCoversLocalMemory(repoDir) {
  const { isGit, excludeFile } = resolveGitInfoExclude(repoDir);
  if (!isGit) return null;

  // Evaluate info/exclude first, then .gitignore (higher precedence in Git), last match wins.
  const patternFiles = [];
  if (excludeFile) patternFiles.push(excludeFile);
  patternFiles.push(path.join(repoDir, '.gitignore'));

  let dirIgnored = false;
  let dirIgnoredTopLevel = false;
  let memoryFileIgnored = false;
  let topicExposed = false;
  for (const file of patternFiles) {
    if (!isRegularTarget(file)) continue;
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const rawLine of stripBom(text).replace(/\r\n?/g, '\n').split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const negated = line.startsWith('!');
      const { norm, rootAnchored } = parseIgnorePattern(negated ? line.slice(1) : line);
      const kind = matchIgnoreRule(norm);
      if (kind === 'dir') {
        dirIgnored = !negated;
        dirIgnoredTopLevel = !negated && (norm === '.local' || norm === '**/.local');
        memoryFileIgnored = !negated;
        topicExposed = negated;
      } else if (kind === 'file') {
        memoryFileIgnored = !negated;
      } else if (negated && rootAnchored && norm === '*' && dirIgnoredTopLevel) {
        dirIgnored = false;
        dirIgnoredTopLevel = false;
        memoryFileIgnored = false;
        topicExposed = true;
      } else if (negated && isNegationExposingLocalMemory(norm, rootAnchored)) {
        if (norm === 'MEMORY.md' || norm === '**/MEMORY.md' || norm === '.local/**/MEMORY.md' || norm === '**/.local/**/MEMORY.md') {
          memoryFileIgnored = false;
        } else {
          memoryFileIgnored = false;
          topicExposed = true;
        }
      }
    }
  }
  return dirIgnored && memoryFileIgnored && !topicExposed;
}

/** Audits one MEMORY.md index and its sibling topic `.md` files (metadata only; never returns raw file content). */
export function auditMemoryStore(memoryFile, { label = 'memory', checkGitIgnore = false, repoDir = null } = {}) {
  const warnings = [];
  const errors = [];
  const stat = inspect(memoryFile);
  if (stat === null) {
    return {
      label, path: memoryFile, status: 'absent', lines: null, estimatedTokens: null,
      topicCount: 0, brokenLinks: [], invalidTopics: [], gitIgnored: null, warnings, errors,
    };
  }
  if (stat === undefined) {
    warnings.push(`${label}: cannot inspect ${memoryFile}`);
    return {
      label, path: memoryFile, status: 'unreadable', lines: null, estimatedTokens: null,
      topicCount: 0, brokenLinks: [], invalidTopics: [], gitIgnored: null, warnings, errors,
    };
  }
  if (stat.isSymbolicLink() && !fs.existsSync(memoryFile)) {
    errors.push(`${label}: broken symlink at ${memoryFile}`);
    return {
      label, path: memoryFile, status: 'broken-link', lines: null, estimatedTokens: null,
      topicCount: 0, brokenLinks: [], invalidTopics: [], gitIgnored: null, warnings, errors,
    };
  }
  if (!isRegularTarget(memoryFile)) {
    warnings.push(`${label}: non-file path at ${memoryFile}`);
    return {
      label, path: memoryFile, status: 'non-file', lines: null, estimatedTokens: null,
      topicCount: 0, brokenLinks: [], invalidTopics: [], gitIgnored: null, warnings, errors,
    };
  }

  let raw = '';
  try {
    raw = fs.readFileSync(memoryFile, 'utf8');
  } catch {
    warnings.push(`${label}: unreadable file at ${memoryFile}`);
    return {
      label, path: memoryFile, status: 'unreadable', lines: null, estimatedTokens: null,
      topicCount: 0, brokenLinks: [], invalidTopics: [], gitIgnored: null, warnings, errors,
    };
  }
  const bytes = Buffer.byteLength(raw, 'utf8');
  const lines = countLines(raw);
  const estimatedTokens = estimateTokens(bytes);
  const memDir = path.dirname(memoryFile);
  const baseReal = realPath(memDir);

  if (lines > MEMORY_LINE_WARN) {
    warnings.push(`${label}: ${memoryFile} is ${lines} lines (> ${MEMORY_LINE_WARN}); split details into topic files.`);
  }

  const brokenLinks = [];
  const seenLinks = new Set();
  for (const relLink of extractRelativeLinks(raw)) {
    if (seenLinks.has(relLink)) continue;
    seenLinks.add(relLink);
    let decoded = relLink;
    try { decoded = decodeURIComponent(relLink); } catch { /* keep raw */ }
    const isWinAbs = /^[a-z]:[\\/]/i.test(decoded);
    const resolved = isWinAbs ? decoded : path.resolve(memDir, decoded);
    if (isWinAbs || !isInside(resolved, memDir)) {
      brokenLinks.push({ link: relLink, reason: 'escapes memory directory' });
      warnings.push(`${label}: link "${relLink}" in ${memoryFile} escapes the memory directory.`);
      continue;
    }
    const targetStat = inspect(resolved);
    if (targetStat === null || targetStat === undefined || (targetStat.isSymbolicLink() && !fs.existsSync(resolved))) {
      brokenLinks.push({ link: relLink, reason: 'missing target' });
      warnings.push(`${label}: broken relative link "${relLink}" in ${memoryFile}.`);
      continue;
    }
    const targetReal = realPath(resolved);
    if (!isInside(targetReal, baseReal)) {
      brokenLinks.push({ link: relLink, reason: 'escapes memory directory' });
      warnings.push(`${label}: link "${relLink}" in ${memoryFile} resolves outside the memory directory.`);
    }
  }

  const invalidTopics = [];
  let topicCount = 0;
  let dirEntries = [];
  try { dirEntries = fs.readdirSync(memDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { dirEntries = []; }
  for (const entry of dirEntries) {
    const lowerName = entry.name.toLowerCase();
    if (!entry.isFile() || !lowerName.endsWith('.md')) continue;
    if (lowerName === 'memory.md' || lowerName === 'handoff.md') continue;
    topicCount += 1;
    const topicPath = path.join(memDir, entry.name);
    let topicRaw = '';
    try { topicRaw = fs.readFileSync(topicPath, 'utf8'); } catch {
      invalidTopics.push({ file: entry.name, errors: ['unreadable file'] });
      warnings.push(`${label}: topic "${entry.name}" in ${memDir} is unreadable.`);
      continue;
    }
    const parsed = parseMemoryFrontmatter(topicRaw);
    if (!parsed.ok) {
      invalidTopics.push({ file: entry.name, errors: parsed.errors });
      warnings.push(`${label}: topic "${entry.name}" has invalid frontmatter (${parsed.errors.join('; ')}).`);
    }
  }

  let gitIgnored = null;
  if (checkGitIgnore && repoDir) {
    gitIgnored = gitIgnoreCoversLocalMemory(repoDir);
    if (gitIgnored === false) {
      warnings.push(`${label}: ${path.relative(repoDir, memDir).replaceAll('\\', '/')} is not ignored in .gitignore or .git/info/exclude (${repoDir}).`);
    }
  }

  return {
    label, path: memoryFile, status: 'ok', lines, estimatedTokens,
    topicCount, brokenLinks, invalidTopics, gitIgnored, warnings, errors,
  };
}

/** Encodes a repository directory path using Claude Code's deterministic folder-name rule. */
export function encodeClaudeProjectPath(dir) {
  return path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-');
}

function normKey(key, platform) {
  return platform === 'win32' ? key.toLowerCase() : key;
}

/** Audits Claude Code project auto-memory folders under <claudeHome>/projects/<key>/memory (read-only metadata only). */
export function auditClaudeAutoMemory(claudeHome, { repoDirs = [], repoRoots = [], platform = process.platform } = {}) {
  const projectsDir = path.join(claudeHome, 'projects');
  const rootStat = inspect(projectsDir);
  if (!rootStat || !rootStat.isDirectory()) return null;

  const repoByKey = new Map();
  for (const repoDir of repoDirs) {
    repoByKey.set(normKey(encodeClaudeProjectPath(repoDir), platform), repoDir);
  }
  // Claude's encoding collapses both separators and hyphens to `-`, so sibling roots like `repos` and `repos-archive` share a prefix.
  // Orphan warnings are therefore reported as "(possible orphan)".
  const rootPrefixes = repoRoots.map((root) => normKey(encodeClaudeProjectPath(root), platform) + '-');

  const folders = [];
  const warnings = [];
  const groupsByKey = new Map();

  let entries = [];
  try { entries = fs.readdirSync(projectsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return null; }

  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    const memDir = path.join(projectsDir, entry.name, 'memory');
    const memStat = inspect(memDir);
    if (!memStat || !memStat.isDirectory()) continue;

    let fileCount = 0;
    let memoryLines = null;
    try {
      for (const item of fs.readdirSync(memDir, { withFileTypes: true })) {
        if (!item.isFile()) continue;
        fileCount += 1;
        if (item.name.toLowerCase() === 'memory.md') {
          try {
            memoryLines = countLines(fs.readFileSync(path.join(memDir, item.name), 'utf8'));
          } catch { /* metadata-only best effort; keep counting remaining files */ }
        }
      }
    } catch { /* metadata-only best effort */ }

    const key = normKey(entry.name, platform);
    const matchedRepo = repoByKey.get(key) ?? null;
    const group = groupsByKey.get(key) ?? { matchedRepo, names: [] };
    group.names.push(entry.name);
    groupsByKey.set(key, group);

    const oversized = fileCount > CLAUDE_MEMORY_FILES_WARN || (memoryLines ?? 0) > MEMORY_LINE_WARN;
    const overlap = matchedRepo !== null && (
      inspect(path.join(matchedRepo, '.agents', 'memory', 'MEMORY.md')) !== null
      || inspect(path.join(matchedRepo, '.local', 'memory', 'MEMORY.md')) !== null
    );
    const orphaned = repoRoots.length > 0
      && matchedRepo === null
      && rootPrefixes.some((prefix) => key.startsWith(prefix));

    folders.push({
      key: entry.name,
      path: memDir,
      fileCount,
      memoryLines,
      matchedRepo,
      oversized,
      duplicate: false,
      overlap,
      orphaned,
    });

    if (oversized) {
      const memNote = memoryLines !== null ? `, MEMORY.md ${memoryLines} lines` : '';
      warnings.push(`Claude auto-memory "${entry.name}" is oversized (${fileCount} file(s)${memNote}); triage durable notes into repo/personal Markdown memory.`);
    }
    if (overlap) {
      warnings.push(`Claude auto-memory "${entry.name}" overlaps repo memory in ${matchedRepo}; consolidate to avoid drift.`);
    }
    if (orphaned) {
      warnings.push(`Claude auto-memory "${entry.name}" has no matching repo directory under --repo-roots (possible orphan).`);
    }
  }

  for (const [key, group] of groupsByKey.entries()) {
    if (group.names.length < 2) continue;
    for (const folder of folders) {
      if (normKey(folder.key, platform) === key) folder.duplicate = true;
    }
    const targetLabel = group.matchedRepo ?? key;
    warnings.push(`Claude auto-memory has ${group.names.length} case-variant folders for ${targetLabel}: ${group.names.join(', ')}.`);
  }

  return { projectsDir, folders, warnings };
}

function normalizeMemoryFilePath(value, { home = null, platform = process.platform } = {}) {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  let expanded = value;
  const homePrefixWin = platform === 'win32' && expanded.startsWith('~\\');
  if (home && (expanded === '~' || expanded.startsWith('~/') || homePrefixWin)) {
    expanded = expanded === '~' ? home : pathImpl.join(home, expanded.slice(2));
  }
  const resolved = pathImpl.resolve(expanded);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function extractMemoryPathsFromJson(file, harness) {
  if (!isRegularTarget(file)) return [];
  let parsed;
  try { parsed = JSON.parse(stripBom(fs.readFileSync(file, 'utf8'))); } catch { return []; }
  const found = [];
  const servers = parsed?.mcpServers;
  if (servers && typeof servers === 'object') {
    for (const [serverName, cfg] of Object.entries(servers)) {
      const val = cfg?.env?.MEMORY_FILE_PATH;
      if (typeof val === 'string' && val.trim()) {
        found.push({ harness, configFile: file, server: serverName, value: val.trim() });
      }
    }
  }
  return found;
}

/** Advances past a TOML basic/literal string starting at `start` (including triple-quoted strings). Returns end index or -1 if unclosed. */
function skipTomlString(text, start) {
  const quote = text[start];
  const triple = text.slice(start, start + 3) === quote.repeat(3);
  if (triple) {
    let i = start + 3;
    while (i < text.length) {
      if (quote === '"' && text[i] === '\\') {
        i += 2;
        continue;
      }
      if (text[i] === quote) {
        let runEnd = i;
        while (runEnd < text.length && text[runEnd] === quote) runEnd += 1;
        if (runEnd - i >= 3) return runEnd;
        i = runEnd;
        continue;
      }
      i += 1;
    }
    return -1;
  }
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\n' || text[i] === '\r') return -1; // single-line TOML strings cannot span newlines
    if (quote === '"' && text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] === quote) return i + 1;
    i += 1;
  }
  return -1;
}

function stripTomlComment(line) {
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' || ch === "'") {
      const end = skipTomlString(line, i);
      if (end === -1) return line;
      i = end - 1;
      continue;
    }
    if (ch === '#') return line.slice(0, i);
  }
  return line;
}

function parseTomlStringValue(raw) {
  const s = raw.trim();
  if (s.startsWith('"')) {
    let out = '';
    for (let i = 1; i < s.length; i += 1) {
      const ch = s[i];
      if (ch === '"') return s.slice(i + 1).trim() === '' ? out : null;
      if (ch === '\\') {
        i += 1;
        const esc = s[i];
        if (esc === '\\') out += '\\';
        else if (esc === '"') out += '"';
        else if (esc === 'n') out += '\n';
        else if (esc === 't') out += '\t';
        else if (esc === 'r') out += '\r';
        else return null;
        continue;
      }
      out += ch;
    }
    return null;
  }
  if (s.startsWith("'")) {
    const end = s.indexOf("'", 1);
    if (end === -1 || s.slice(end + 1).trim() !== '') return null;
    return s.slice(1, end);
  }
  return null;
}

function extractMemoryFilePathFromAssignment(text) {
  const m = /^\s*(?:MEMORY_FILE_PATH|"MEMORY_FILE_PATH"|'MEMORY_FILE_PATH')\s*=\s*(.+)$/.exec(text);
  if (!m) return null;
  return parseTomlStringValue(m[1]);
}

function splitTomlInlineEntries(body) {
  const entries = [];
  let start = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '"' || ch === "'") {
      const end = skipTomlString(body, i);
      if (end === -1) return null; // unclosed or multiline string; refuse unsafe split
      i = end - 1;
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') {
      if (braceDepth === 0) return null; // malformed brace balance; fail closed
      braceDepth -= 1;
    } else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') {
      if (bracketDepth === 0) return null; // malformed bracket balance; fail closed
      bracketDepth -= 1;
    } else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
      entries.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (braceDepth !== 0 || bracketDepth !== 0) return null;
  entries.push(body.slice(start));
  return entries;
}

function extractMemoryFilePathFromInlineEnv(text) {
  const m = /^\s*(?:env|"env"|'env')\s*=\s*\{([\s\S]*)\}\s*$/.exec(text);
  if (!m) return null;
  const parts = splitTomlInlineEntries(m[1]);
  if (parts === null) return null;
  for (const part of parts) {
    const val = extractMemoryFilePathFromAssignment(part);
    if (val !== null) return val;
  }
  return null;
}

/** Replaces TOML multiline triple-quoted string contents with empty strings so headers/assignments inside cannot spoof parsing. */
function blankTomlMultilineStrings(raw) {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '#') {
      const nl = raw.indexOf('\n', i);
      if (nl === -1) { out += raw.slice(i); break; }
      out += raw.slice(i, nl + 1);
      i = nl + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const triple = raw.slice(i, i + 3) === ch.repeat(3);
      const end = skipTomlString(raw, i);
      if (triple) {
        if (end === -1) break; // unclosed multiline string: fail closed
        out += ch + ch;
        i = end;
        continue;
      }
      if (end === -1) break; // unclosed single-line string: fail closed
      out += raw.slice(i, end);
      i = end;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function extractMemoryPathsFromToml(file, harness) {
  if (!isRegularTarget(file)) return [];
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const sanitized = blankTomlMultilineStrings(stripBom(raw).replace(/\r\n?/g, '\n'));
  const found = [];
  let currentServer = null;
  let inMcpEnv = false;
  let inMcpServer = false;
  for (const rawLine of sanitized.split('\n')) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;
    const header = /^\[{1,2}\s*([^\]]+?)\s*\]{1,2}$/.exec(line);
    if (header) {
      const table = header[1].trim();
      const envMatch = /^mcp_servers\.((?:"[^"]*"|'[^']*'|[^.\s]+))\.env$/.exec(table);
      const srvMatch = /^mcp_servers\.((?:"[^"]*"|'[^']*'|[^.\s]+))$/.exec(table);
      if (envMatch) {
        currentServer = envMatch[1].replace(/^["']|["']$/g, '');
        inMcpEnv = true;
        inMcpServer = false;
      } else if (srvMatch) {
        currentServer = srvMatch[1].replace(/^["']|["']$/g, '');
        inMcpEnv = false;
        inMcpServer = true;
      } else {
        currentServer = null;
        inMcpEnv = false;
        inMcpServer = false;
      }
      continue;
    }
    if (inMcpEnv && currentServer) {
      const val = extractMemoryFilePathFromAssignment(line);
      if (val && val.trim()) {
        found.push({ harness, configFile: file, server: currentServer, value: val.trim() });
      }
    } else if (inMcpServer && currentServer) {
      const inlineVal = extractMemoryFilePathFromInlineEnv(line);
      if (inlineVal && inlineVal.trim()) {
        found.push({ harness, configFile: file, server: currentServer, value: inlineVal.trim() });
        continue;
      }
      const dottedMatch = /^\s*(?:env|"env"|'env')\s*\.\s*(.+)$/.exec(line);
      if (dottedMatch) {
        const val = extractMemoryFilePathFromAssignment(dottedMatch[1]);
        if (val && val.trim()) {
          found.push({ harness, configFile: file, server: currentServer, value: val.trim() });
        }
      }
    }
  }
  return found;
}

/** Silent-when-unused check for divergent MCP MEMORY_FILE_PATH entries across harness configs rooted inside home/homes. */
export function auditMcpMemorySplitBrain({ home, homes, platform = process.platform }) {
  const entries = [];
  if (home) entries.push(...extractMemoryPathsFromJson(path.join(home, '.claude.json'), 'claude'));
  if (homes?.claude) entries.push(...extractMemoryPathsFromJson(path.join(homes.claude, 'settings.json'), 'claude'));
  if (homes?.codex) entries.push(...extractMemoryPathsFromToml(path.join(homes.codex, 'config.toml'), 'codex'));
  if (homes?.copilot) entries.push(...extractMemoryPathsFromJson(path.join(homes.copilot, 'mcp-config.json'), 'copilot'));
  if (homes?.antigravity) entries.push(...extractMemoryPathsFromJson(path.join(homes.antigravity, 'antigravity', 'mcp_config.json'), 'antigravity'));

  const distinct = new Map();
  for (const entry of entries) {
    const norm = normalizeMemoryFilePath(entry.value, { home, platform });
    if (!distinct.has(norm)) distinct.set(norm, entry.value);
  }
  const splitBrain = distinct.size >= 2;
  const warnings = [];
  if (splitBrain) {
    const summary = entries.map((e) => `${e.harness} (${e.server}): ${e.value}`).join('; ');
    warnings.push(`MCP MEMORY_FILE_PATH split-brain detected across harnesses: ${summary}. Align them or remove unused MCP memory servers.`);
  }
  return { configuredCount: entries.length, distinctPaths: [...distinct.values()], entries, splitBrain, warnings };
}
