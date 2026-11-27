// File-tree helpers: walking a folder without following links, and SHA-256 manifests of skill folders.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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

export function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** Throws unless the entry is a regular file or a folder: a skill source's links are refused, never followed. */
export function assertPlainSourceEntry(dir, entry) {
  if (entry.type === 'link' || entry.type === 'other') {
    throw new Error(`${path.join(dir, entry.path)}: a skill source may hold only regular files and folders; links are not followed (replace it with a regular file or folder)`);
  }
}

/** The manifest of a source skill: { relative path: SHA-256 } of its regular files. */
export function sourceManifest(dir) {
  const files = Object.create(null);
  for (const entry of walk(dir)) {
    assertPlainSourceEntry(dir, entry);
    if (entry.type === 'file') files[entry.path] = sha256(fs.readFileSync(path.join(dir, entry.path)));
  }
  return files;
}

/**
 * True when the folder holds exactly the manifest's files with the same contents: no file added, changed or missing,
 * and no link anywhere. Folders are not compared. Entries named in `ignore` (top level, regular files) are skipped.
 */
export function matchesManifest(dir, manifest, ignore = []) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return false;
  let count = 0;
  for (const entry of walk(dir)) {
    if (entry.type === 'dir' || (entry.type === 'file' && ignore.includes(entry.path))) continue;
    if (entry.type !== 'file' || !Object.hasOwn(manifest, entry.path)) return false;
    if (sha256(fs.readFileSync(path.join(dir, entry.path))) !== manifest[entry.path]) return false;
    count += 1;
  }
  return count === Object.keys(manifest).length;
}
