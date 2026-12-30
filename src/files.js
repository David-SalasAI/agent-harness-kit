// File-tree helpers: walking a folder without following links, and SHA-256 manifests of skill folders.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL_MARKER_FILE } from './format.js';

/**
 * Every entry under a folder, sorted by relative path ('/' separators). Links (symbolic links and junctions) are
 * reported as 'link' and never followed. type: 'file' | 'dir' | 'link' | 'other'.
 */
export function walk(dir, prefix = '') {
  const entries = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) entries.push({ path: relative, type: 'link' });
    else if (entry.isDirectory()) entries.push({ path: relative, type: 'dir' }, ...walk(path.join(dir, entry.name), relative));
    else entries.push({ path: relative, type: entry.isFile() ? 'file' : 'other' });
  }
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * On Windows a file, or a folder with any file in it, cannot be renamed while it is open, and a scanner or indexer
 * briefly opens files just written. A failed rename moves nothing, so it is retried a few times (about 0.3 s in all)
 * before it counts. `check` runs before every attempt and throws when the rename is no longer allowed.
 */
const RENAME_RETRY_MS = [10, 20, 40, 80, 160];

export function renameWithRetry(from, to, check) {
  for (let attempt = 0; ; attempt += 1) {
    check?.();
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      const transient = process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code);
      if (!transient || attempt >= RENAME_RETRY_MS.length) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_RETRY_MS[attempt]);
    }
  }
}

const CHUNK = 64 * 1024;
const CR = 0x0d;
const LF = 0x0a;

/**
 * The SHA-256 of a file, read in chunks (never whole). A text file (no NUL byte anywhere) is hashed with every CRLF
 * converted to LF, so a copy whose line endings Git converted (core.autocrlf) still matches its manifest; a binary
 * file is hashed as it is.
 */
export function hashFile(file) {
  const raw = crypto.createHash('sha256');
  const text = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(CHUNK);
  let binary = false;
  let pendingCr = false; // a CR that ended the previous chunk, held back until the next byte shows whether an LF follows
  const fd = fs.openSync(file, 'r');
  try {
    for (let length; (length = fs.readSync(fd, buffer, 0, CHUNK, null)) > 0;) {
      const chunk = buffer.subarray(0, length);
      raw.update(chunk);
      if (binary) continue;
      if (chunk.includes(0)) { binary = true; continue; }
      if (pendingCr && chunk[0] !== LF) text.update(Buffer.of(CR));
      pendingCr = chunk[length - 1] === CR;
      const end = pendingCr ? length - 1 : length;
      let from = 0;
      for (let at = chunk.indexOf(CR); at !== -1 && at < end; at = chunk.indexOf(CR, at + 1)) {
        if (chunk[at + 1] === LF) { text.update(chunk.subarray(from, at)); from = at + 1; }
      }
      text.update(chunk.subarray(from, end));
    }
  } finally {
    fs.closeSync(fd);
  }
  if (binary) return raw.digest('hex');
  if (pendingCr) text.update(Buffer.of(CR));
  return text.digest('hex');
}

/**
 * Throws unless the entry is a regular file or a folder: a skill source's links are refused, never followed. A file
 * named like the kit's marker at the top of a skill is refused too: it would be taken for the copy's marker.
 */
export function assertPlainSourceEntry(dir, entry) {
  if (entry.type === 'link' || entry.type === 'other') {
    throw new Error(`${path.join(dir, entry.path)}: a skill source may hold only regular files and folders; links are not followed (replace it with a regular file or folder)`);
  }
  if (entry.path.toLowerCase() === SKILL_MARKER_FILE.toLowerCase()) {
    throw new Error(`${path.join(dir, entry.path)}: a skill source may not hold a file named ${SKILL_MARKER_FILE} at its top; the kit writes that file into its copies (rename it)`);
  }
}

/** The manifest of a source skill: { relative path: SHA-256 } of its regular files. */
export function sourceManifest(dir) {
  const files = Object.create(null);
  for (const entry of walk(dir)) {
    assertPlainSourceEntry(dir, entry);
    if (entry.type === 'file') files[entry.path] = hashFile(path.join(dir, entry.path));
  }
  return files;
}

/**
 * Compares a folder with a manifest: 'match' when it holds exactly the manifest's files with the same contents (no
 * file added, changed or missing, and no link anywhere); 'subset' when files are only missing (every file present is
 * in the manifest and unchanged, and there is no link); 'differs' otherwise. Folders are not compared. Entries named
 * in `ignore` (top level, regular files) are skipped.
 */
export function compareManifest(dir, manifest, ignore = []) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return 'differs';
  let count = 0;
  for (const entry of walk(dir)) {
    if (entry.type === 'dir' || (entry.type === 'file' && ignore.includes(entry.path))) continue;
    if (entry.type !== 'file' || !Object.hasOwn(manifest, entry.path)) return 'differs';
    if (hashFile(path.join(dir, entry.path)) !== manifest[entry.path]) return 'differs';
    count += 1;
  }
  return count === Object.keys(manifest).length ? 'match' : 'subset';
}

/** True when the folder holds exactly the manifest's files with the same contents (see compareManifest). */
export function matchesManifest(dir, manifest, ignore = []) {
  return compareManifest(dir, manifest, ignore) === 'match';
}
