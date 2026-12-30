// Global user-scope instruction pointers: Claude Code (@-import preserving trailing notes) and file symlinks for Codex,
// Copilot, Antigravity and Freehand. Never overwrites a foreign regular file without --replace-copies, and never replaces a link
// pointing elsewhere.
import fs from 'node:fs';
import path from 'node:path';
import { INSTRUCTION_MARKER, toLf } from './format.js';
import { inspect, realPath, samePath } from './ownership.js';

function timestampSuffix(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** An unused `<file>.bak-<timestamp>` path; also used for the settings file in src/hooks.js. */
export function uniqueBackupPath(target) {
  const base = `${target}.bak-${timestampSuffix()}`;
  if (inspect(base) === null) return base;
  for (let i = 1; i < 100; i += 1) {
    const candidate = `${base}-${i}`;
    if (inspect(candidate) === null) return candidate;
  }
  throw new Error(`could not pick an unused backup path for ${target}`);
}

/** The error for a file symlink that could not be created, with what to do about it on Windows. */
export function symlinkError(error) {
  const hint = process.platform === 'win32' && error?.code === 'EPERM'
    ? ' Turn on Windows Developer Mode (Settings > System > For developers) or run elevated.'
    : '';
  return new Error(`could not create symlink (${error.code ?? error.message}).${hint}`);
}

export function resolveInstructionsSource(sourceRoot, explicitPath, cwd, { requiredForMissing = true } = {}) {
  if (explicitPath !== undefined) {
    const resolved = path.resolve(cwd, explicitPath);
    if (!fs.existsSync(resolved)) {
      if (requiredForMissing) throw new Error(`--instructions: file not found: ${resolved}`);
      return { path: resolved, explicit: true };
    }
    if (!fs.statSync(resolved).isFile()) {
      throw new Error(`--instructions: not a regular file: ${resolved}`);
    }
    return { path: resolved, explicit: true };
  }
  const bundled = path.join(sourceRoot, 'global', 'AGENTS.md');
  if (fs.existsSync(bundled) && fs.statSync(bundled).isFile()) return { path: realPath(bundled), explicit: false };
  return null;
}

function readLinkTarget(target) {
  const linked = fs.readlinkSync(target).replace(/^\\\\\?\\/, '');
  return path.resolve(path.dirname(target), linked);
}

function parseClaudeImport(text) {
  const lf = toLf(text);
  const lines = lf.split('\n');
  if (lines[0] !== INSTRUCTION_MARKER || !lines[1]?.startsWith('@')) return null;
  const imported = lines[1].slice(1).trim();
  if (!imported) return null;
  const tail = lines.slice(2).join('\n');
  return { imported, hasTail: tail.trim().length > 0, tail };
}

export function instructionState(target, sourcePath, mode) {
  const stat = inspect(target);
  if (stat === null) return { state: 'absent' };
  if (!stat) return { state: 'foreign' };
  if (stat.isSymbolicLink()) {
    const broken = !fs.existsSync(target);
    let resolved;
    try { resolved = readLinkTarget(target); } catch { return { state: 'other-link', broken }; }
    if (mode !== 'claude-import' && sourcePath && samePath(resolved, sourcePath)) {
      return { state: 'our-link', resolved, broken };
    }
    return { state: 'other-link', resolved, broken };
  }
  if (!stat.isFile()) return { state: 'foreign' };
  if (mode === 'claude-import') {
    let text;
    try { text = fs.readFileSync(target, 'utf8'); } catch { return { state: 'foreign' }; }
    const parsed = parseClaudeImport(text);
    if (parsed) return { state: 'our-import', ...parsed };
  }
  return { state: 'regular-file' };
}

function renderClaudeImport(sourcePath, tail = '') {
  const posixSource = sourcePath.replaceAll('\\', '/');
  const head = `${INSTRUCTION_MARKER}\n@${posixSource}\n`;
  if (!tail || tail.trim().length === 0) return head;
  return head + tail;
}

export function planInstructions(ctx, actions) {
  if (!ctx.instructionsSource) return;
  const sourcePath = ctx.instructionsSource;
  const replaceCopies = ctx.replaceCopies === true;

  for (const adapter of ctx.adapters) {
    const spec = adapter.globalInstructions;
    if (!spec) continue;
    const home = ctx.homes[adapter.id];
    const target = path.join(home, spec.file);
    const info = instructionState(target, sourcePath, spec.mode);
    const base = {
      kind: 'instructions',
      harnesses: [adapter.id],
      adapter,
      name: spec.file,
      path: target,
      source: sourcePath,
      mode: spec.mode,
    };

    if (ctx.uninstall) {
      if (info.state === 'absent') continue;
      if (info.state === 'our-link') {
        actions.push({ ...base, op: 'remove', detail: `symlink pointing to ${sourcePath}` });
      } else if (info.state === 'our-import') {
        const importedPath = path.resolve(path.dirname(target), info.imported);
        if (!samePath(importedPath, sourcePath)) {
          actions.push({ ...base, op: 'skip', detail: `imports a different instructions file (${info.imported}); left alone` });
        } else if (info.hasTail) {
          actions.push({ ...base, op: 'skip', detail: 'kept: holds harness-specific lines after the import' });
        } else {
          actions.push({ ...base, op: 'remove', detail: 'generated import pointing to global instructions' });
        }
      } else {
        actions.push({ ...base, op: 'skip', detail: 'exists and is not managed by this kit; left alone' });
      }
      continue;
    }

    if (spec.mode === 'claude-import') {
      if (info.state === 'absent') {
        actions.push({ ...base, op: 'write', content: renderClaudeImport(sourcePath), detail: `import ${sourcePath}` });
      } else if (info.state === 'our-import') {
        const expected = renderClaudeImport(sourcePath, info.tail);
        const current = toLf(fs.readFileSync(target, 'utf8'));
        if (current === expected) actions.push({ ...base, op: 'ok', detail: `imports ${sourcePath}` });
        else actions.push({ ...base, op: 'write', content: expected, detail: `update import to ${sourcePath}` });
      } else if (info.state === 'regular-file' && replaceCopies) {
        actions.push({
          ...base,
          op: 'write',
          backup: true,
          content: renderClaudeImport(sourcePath),
          detail: `exists as a regular file; back up and replace with import of ${sourcePath}`,
        });
      } else {
        const reason = info.state === 'other-link'
          ? `exists as a link to ${info.resolved}; left alone`
          : 'exists as a regular file (rerun with --replace-copies to back up and replace)';
        actions.push({ ...base, op: 'skip', detail: reason });
      }
      continue;
    }

    // symlink mode (Codex, Copilot, Antigravity, Freehand)
    if (info.state === 'absent') {
      actions.push({ ...base, op: 'link', detail: `symlink -> ${sourcePath}` });
    } else if (info.state === 'our-link') {
      actions.push({ ...base, op: 'ok', detail: `linked to ${sourcePath}` });
    } else if (info.state === 'regular-file' && replaceCopies) {
      actions.push({
        ...base,
        op: 'link',
        backup: true,
        detail: `exists as a regular file; back up and replace with symlink -> ${sourcePath}`,
      });
    } else {
      const reason = info.state === 'other-link'
        ? `exists as a link to ${info.resolved}; left alone`
        : 'exists as a regular file (rerun with --replace-copies to back up and replace)';
      actions.push({ ...base, op: 'skip', detail: reason });
    }
  }
}

export function executeInstruction(action, ctx) {
  const current = instructionState(action.path, action.source, action.mode);
  if (action.op === 'remove') {
    if (current.state === 'absent') return 'removed';
    if (action.mode === 'claude-import') {
      const importedPath = current.imported ? path.resolve(path.dirname(action.path), current.imported) : null;
      if (current.state !== 'our-import' || current.hasTail || !importedPath || !samePath(importedPath, action.source)) {
        throw new Error('changed since it was planned; left alone');
      }
      fs.rmSync(action.path);
      return 'removed';
    }
    if (current.state !== 'our-link') throw new Error('changed since it was planned; left alone');
    fs.unlinkSync(action.path);
    return 'removed';
  }

  const allowedStates = action.backup
    ? ['absent', 'regular-file']
    : action.mode === 'claude-import'
      ? ['absent', 'our-import']
      : ['absent', 'our-link'];
  if (!allowedStates.includes(current.state)) {
    throw new Error('changed since it was planned and is no longer replaceable; left alone');
  }

  fs.mkdirSync(path.dirname(action.path), { recursive: true });
  let backupPath = null;
  if (current.state === 'regular-file') {
    if (!ctx.replaceCopies) throw new Error('exists as a regular file; left alone');
    backupPath = uniqueBackupPath(action.path);
    fs.copyFileSync(action.path, backupPath, fs.constants.COPYFILE_EXCL);
  }

  if (action.mode === 'claude-import') {
    const content = current.state === 'our-import'
      ? renderClaudeImport(action.source, current.tail)
      : action.content;
    try {
      fs.writeFileSync(action.path, content, { flag: current.state === 'absent' ? 'wx' : 'w' });
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error('changed since it was planned; left alone');
      throw error;
    }
    return backupPath ? `wrote (old file kept as ${backupPath})` : 'wrote';
  }

  // symlink mode
  if (current.state === 'our-link') return 'linked';
  if (backupPath) {
    fs.rmSync(action.path);
  }
  try {
    fs.symlinkSync(action.source, action.path, 'file');
    return backupPath ? `linked (old file kept as ${backupPath})` : 'linked';
  } catch (error) {
    if (backupPath) {
      try { fs.copyFileSync(backupPath, action.path); fs.rmSync(backupPath); } catch { /* keep backup if restore fails */ }
    }
    throw symlinkError(error);
  }
}
