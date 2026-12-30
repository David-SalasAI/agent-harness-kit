// User-scope hooks for a harness that loads them only from its own settings file (Freehand: config.json). Each file in
// <source>/hooks/<adapter id>/ is linked into a folder of the kit's in the harness home and registered in the settings.
// The settings file belongs to the user and may hold secrets: only the kit's own entries change, everything else keeps
// its order and spelling, and neither its values nor a parser message quoting them is ever printed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { renameWithRetry } from './files.js';
import { symlinkError, uniqueBackupPath } from './instructions.js';
import { inspect, realPath, samePath } from './ownership.js';
import { isEphemeralSource } from './source.js';

const TIMEOUT_S = 15;
const CHANGED = 'changed since it was planned; left alone';
/** A name from temporaryName: what an interrupted run can leave behind. */
const TEMPORARY = /^\.(.+)\.\d+\.[0-9a-f]{6}\.tmp$/;

/** The hooks a source ships for one harness: [{ event, name, source }]. Anything wrong with them is an error. */
export function readHookSource(sourceRoot, adapter) {
  const dir = path.join(sourceRoot, 'hooks', adapter.id);
  if (inspect(dir) === null) return [];
  const hooks = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.isDirectory() || /^\.|~$/.test(entry.name)) continue; // helpers; hidden files and editor backups
    const source = path.join(dir, entry.name);
    if (!entry.isFile()) throw new Error(`${source}: a hook must be a regular file, not a link`);
    const event = path.parse(entry.name).name;
    if (!adapter.hooks.events.includes(event)) {
      throw new Error(`${source}: "${event}" is not a ${adapter.title} hook event (known: ${adapter.hooks.events.join(', ')})`);
    }
    const other = hooks.find((hook) => hook.event === event);
    if (other) throw new Error(`${source}: a second file for the event ${event}, beside ${other.name}`);
    if (!isExecutable(source)) throw new Error(`${source}: not executable; run chmod +x on it`);
    hooks.push({ event, name: entry.name, source });
  }
  return hooks;
}

/** Whether a file can be run; Windows has no executable bit. */
function isExecutable(file) {
  return process.platform === 'win32' || (fs.statSync(file).mode & 0o111) !== 0;
}

/**
 * JSON as a tree that prints back with the same keys, order, numbers and strings, which JSON.parse alone does not keep
 * (number-like keys move to the front, long numbers are rounded). Nodes: { members: [{ raw, key, value }] },
 * { items } or { raw }. Throws, without quoting the text, when it is not valid JSON.
 */
function parseTree(text) {
  try { JSON.parse(text); } catch { throw new Error('is not valid JSON'); }
  const tokens = text.match(/"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g);
  let at = 0;
  const readValue = () => {
    const token = tokens[at++];
    if (token !== '{' && token !== '[') return { raw: token };
    const list = [];
    const close = token === '{' ? '}' : ']';
    while (tokens[at] !== close) {
      if (tokens[at] === ',') at += 1;
      if (token === '[') { list.push(readValue()); continue; }
      const raw = tokens[at];
      at += 2; // the key and its colon
      list.push({ raw, key: JSON.parse(raw), value: readValue() });
    }
    at += 1;
    return token === '{' ? { members: list } : { items: list };
  };
  return readValue();
}

/** Prints a tree as Freehand writes its settings: an indent of one space, non-ASCII text as it is. */
function printTree(node, indent = '') {
  if (node.raw !== undefined) return node.raw;
  const inner = `${indent} `;
  const lines = node.members
    ? node.members.map((member) => `${member.raw}: ${printTree(member.value, inner)}`)
    : node.items.map((item) => printTree(item, inner));
  const [open, close] = node.members ? '{}' : '[]';
  return lines.length === 0 ? open + close : `${open}\n${lines.map((line) => inner + line).join(',\n')}\n${indent}${close}`;
}

const stringValue = (node) => (node?.raw?.startsWith('"') ? JSON.parse(node.raw) : null);
/** The member a JSON parser would return: of a repeated key, the last. */
const memberOf = (node, key) => node?.members?.findLast((member) => member.key === key);
const toMember = (key, value) => ({ raw: JSON.stringify(key), key, value });
const entriesOf = (value) => value.items ?? [value];
/** The shell command of one entry under an event: the string itself, or an object's `command`. */
const commandOf = (entry) => stringValue(entry) ?? stringValue(memberOf(entry, 'command')?.value);

function quoteForSh(text) {
  return `'${text.replaceAll('\'', '\'\\\'\'')}'`;
}

/** The file an entry runs when its form is exactly the kit's, for this home or another: <home>/<hooks folder>/<event>.<ext>. */
function exactFile(entry, event, adapter) {
  const command = commandOf(entry);
  if (!command?.startsWith('\'')) return null;
  const file = command.slice(1, -1).replaceAll('\'\\\'\'', '\'');
  return quoteForSh(file) === command && path.isAbsolute(file) && path.normalize(file) === file
    && path.parse(file).name === event && path.dirname(file).endsWith(path.sep + adapter.hooks.dir) ? file : null;
}

const isIn = (file, dir) => samePath(realPath(path.dirname(file)), realPath(dir));

/**
 * The file an entry of the kit's runs, or null for an entry of the user's, which the kit never changes. The kit's has the
 * exact form, and its file is nobody else's: absent or the kit's link in this home's folder, gone in another home's.
 */
function kitFile(entry, event, dir, adapter) {
  const file = exactFile(entry, event, adapter);
  if (file === null) return null;
  const isKits = isIn(file, dir) ? linkState(file, adapter) !== 'foreign' : ['missing', 'a broken link'].includes(hookFileStatus(file));
  return isKits ? file : null;
}

/** A path in a command, whatever its letter case and separators: a shell on Windows takes `/`, `\` and `\\` alike. */
const plainSpelling = (text) => text.replace(/[\\/]+/g, '/').toLowerCase();
/** Whether an entry's command names the kit's hooks folder, of any home: it may run a file in it. */
const mentionsFolder = (entry, adapter) => plainSpelling(commandOf(entry) ?? '').includes(plainSpelling(adapter.hooks.dir));

/**
 * The settings file: { digest, mode, tree } with digest null when it is absent, and `blocked`, the reason why the kit
 * must not change it. A link is read through, though still blocked. No tree: what the file holds is unknown.
 */
function readSettings(file) {
  let stat = inspect(file);
  if (stat === null) return { digest: null, mode: 0o600, tree: { members: [] } };
  let blocked;
  if (stat?.isSymbolicLink()) {
    blocked = 'is a symbolic link';
    try { stat = fs.statSync(file); } catch { /* a broken link */ }
  }
  if (!stat?.isFile()) return { blocked: blocked ?? 'is not a regular file' };
  try {
    const bytes = fs.readFileSync(file);
    const tree = parseTree(decodeUtf8(bytes));
    if (!tree.members) throw new Error('does not hold a JSON object');
    const hooks = tree.members.filter((member) => member.key === 'hooks');
    if (hooks.length > 1) throw new Error('holds "hooks" more than once');
    if (hooks.length === 1) {
      if (!hooks[0].value.members) throw new Error('has a "hooks" value that is not an object');
      const events = hooks[0].value.members.map((member) => member.key);
      if (new Set(events).size !== events.length) throw new Error('holds an event under "hooks" more than once');
    }
    return { digest: crypto.createHash('sha256').update(bytes).digest('hex'), mode: stat.mode & 0o777, tree, blocked };
  } catch (error) {
    return { blocked: blocked ?? (error.code ? `cannot be read (${error.code})` : error.message) };
  }
}

function decodeUtf8(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new Error('is not valid UTF-8'); }
}

/**
 * Changes the kit's entries in the tree to exactly `wanted` ([{ event, name, path }]), keeping an entry already there
 * (with a timeout the user changed). Returns the event names added to, removed from and `shared` (wanted, with an entry of
 * the user's that mentions the kit's folder), or throws when an event the kit must add to holds something that is not a hook.
 */
function editEntries(tree, { wanted, dir, adapter }) {
  const added = [];
  const removed = [];
  const shared = [];
  let hooks = memberOf(tree, 'hooks');
  const events = new Set([...(hooks?.value.members ?? []).map((member) => member.key), ...wanted.map((hook) => hook.event)]);
  for (const event of events) {
    let want = wanted.find((hook) => hook.event === event);
    const member = memberOf(hooks?.value, event);
    const before = member ? entriesOf(member.value) : [];
    if (want && before.some((entry) => mentionsFolder(entry, adapter) && kitFile(entry, event, dir, adapter) === null)) shared.push(event);
    const after = before.filter((entry) => {
      const file = kitFile(entry, event, dir, adapter);
      if (file === null) return true;
      if (path.basename(file) !== want?.name || !isIn(file, dir)) return false;
      want = undefined;
      return true;
    });
    if (after.length < before.length) removed.push(event);
    if (want) {
      if (member && !member.value.items && !member.value.members && stringValue(member.value) === null) {
        throw new Error(`has a value under "hooks" for ${event} that is not a hook`);
      }
      after.push({ members: [
        toMember('command', { raw: JSON.stringify(quoteForSh(want.path)) }), toMember('timeout_s', { raw: String(TIMEOUT_S) }),
      ] });
      added.push(event);
    }
    if (!added.includes(event) && !removed.includes(event)) continue;
    if (!hooks) tree.members.push(hooks = toMember('hooks', { members: [] }));
    if (after.length === 0) hooks.value.members.splice(hooks.value.members.indexOf(member), 1);
    else if (member) member.value = { items: after };
    else hooks.value.members.push(toMember(event, { items: after }));
  }
  if (removed.length > 0 && hooks.value.members.length === 0) tree.members.splice(tree.members.indexOf(hooks), 1);
  return { added, removed, shared };
}

/** The event of an entry that may run this file of the kit's folder: any that mentions the folder, but the kit's for another file. */
function eventUsing(tree, name, dir, adapter) {
  return memberOf(tree, 'hooks')?.value.members.find(({ key: event, value }) => entriesOf(value).some((entry) => {
    const file = kitFile(entry, event, dir, adapter);
    return file === null ? mentionsFolder(entry, adapter) : path.basename(file) === name;
  }))?.key;
}

/**
 * 'absent', 'current' (a link to `source`), 'ours' (a link the kit made for this or another source: it points to a file
 * of the same name in a hooks/<adapter id> folder, whether or not that still exists) or 'foreign' (never touched). For a
 * temporary link, the name is that of the link it was to become.
 */
function linkState(file, adapter, source) {
  const stat = inspect(file);
  if (stat === null) return 'absent';
  if (!stat?.isSymbolicLink()) return 'foreign';
  let target;
  try { target = path.resolve(path.dirname(file), fs.readlinkSync(file).replace(/^\\\\\?\\/, '')); } catch { return 'foreign'; }
  if (source && samePath(target, source)) return 'current';
  const name = TEMPORARY.exec(path.basename(file))?.[1] ?? path.basename(file);
  return samePath(target, path.join(path.dirname(target), '..', '..', 'hooks', adapter.id, name)) ? 'ours' : 'foreign';
}

/** False when something other than a plain folder is at the path: the kit then neither writes nor removes through it. */
function isPlainFolderOrAbsent(dir) {
  const stat = inspect(dir);
  return stat === null || (stat !== undefined && stat.isDirectory() && !stat.isSymbolicLink());
}

function placesOf(adapter, home) {
  return { dir: path.join(home, adapter.hooks.dir), config: path.join(home, adapter.hooks.configFile) };
}

/** Plans the links, then the settings change, then the removal of links, so a registered hook always has its file. */
export function planHooks(ctx, actions) {
  if (ctx.scope !== 'user') return;
  for (const adapter of ctx.adapters) {
    if (!adapter.hooks) continue;
    const { dir, config } = placesOf(adapter, ctx.homes[adapter.id]);
    const base = { kind: 'hook', harnesses: [adapter.id], adapter, dir, config };
    const settings = { ...base, name: adapter.hooks.configFile, path: config };
    const shipped = ctx.uninstall ? [] : readHookSource(ctx.sourceRoot, adapter).map((hook) => ({ ...hook, path: path.join(dir, hook.name) }));
    if (!ctx.uninstall && isEphemeralSource(ctx.sourceRoot)) {
      if (shipped.length === 0 && inspect(dir) === null) continue;
      actions.push({
        ...base, op: 'skip', name: path.basename(dir), path: dir,
        detail: 'no hook was linked, registered or removed: the source is in node_modules, a package cache or the temporary folder, which may be deleted',
      });
      continue;
    }
    const found = readSettings(config);
    if (!isPlainFolderOrAbsent(dir)) {
      actions.push({ ...base, op: 'skip', name: path.basename(dir), path: dir, detail: 'not a plain folder; no hook was linked, registered or removed' });
      continue;
    }

    const states = new Map(shipped.map((hook) => [hook.name, linkState(hook.path, adapter, hook.source)]));
    const wanted = shipped.filter((hook) => states.get(hook.name) !== 'foreign');
    let { blocked } = found;
    let edit;
    try { edit = found.tree && editEntries(found.tree, { wanted, dir, adapter }); } catch (error) { blocked ??= error.message; }
    if (blocked) {
      const stays = !found.tree ? '. If it holds an entry of the kit\'s, that entry stays'
        : edit?.removed.length > 0 ? `. The kit's entry under ${edit.removed.join(', ')} should go but stays: remove it yourself` : '';
      if (stays || shipped.length > 0 || inspect(dir) !== null) {
        actions.push({ ...settings, op: 'skip', detail: `${blocked}; left alone, and no hook was linked, registered or removed${stays}` });
      }
      continue;
    }

    for (const hook of shipped) {
      const action = { ...base, name: hook.name, path: hook.path, source: hook.source, detail: `${hook.event}: symlink -> ${hook.source}` };
      const state = states.get(hook.name);
      if (state === 'foreign') actions.push({ ...action, op: 'skip', detail: 'exists and is not this kit\'s link; left alone, and not registered' });
      else actions.push({ ...action, op: state === 'current' ? 'ok' : 'link' });
    }
    const { added, removed, shared } = edit;
    const others = shared.length > 0 ? `; another entry under ${shared.join(', ')} also mentions the kit's hooks folder and was left alone` : '';
    if (added.length > 0 || removed.length > 0) {
      const what = [added.length > 0 && `register ${added.join(', ')}`, removed.length > 0 && `remove the kit's entry from ${removed.join(', ')}`];
      const how = found.digest === null ? 'new file' : 'backed up first; other settings stay';
      actions.push({ ...settings, op: 'write', wanted, digest: found.digest, detail: `hooks: ${what.filter(Boolean).join('; ')} (${how})${others}` });
    } else if (wanted.length > 0) {
      actions.push({ ...settings, op: 'ok', detail: `hooks registered: ${wanted.map((hook) => hook.event).join(', ')}${others}` });
    }

    for (const name of inspect(dir) === null ? [] : fs.readdirSync(dir).sort()) {
      if (states.has(name)) continue;
      const action = { ...base, name, path: path.join(dir, name) };
      const user = eventUsing(found.tree, name, dir, adapter);
      if (linkState(action.path, adapter) === 'foreign') {
        actions.push({ ...action, op: 'skip', detail: 'in the kit\'s hooks folder but not this kit\'s link; left alone' });
      } else if (user !== undefined) {
        actions.push({ ...action, op: 'skip', detail: `kept: an entry of yours under ${user} in ${adapter.hooks.configFile} mentions the kit's hooks folder` });
      } else if (TEMPORARY.test(name)) {
        actions.push({ ...action, op: 'remove', detail: 'a temporary link left by an interrupted run of this kit' });
      } else {
        actions.push({ ...action, op: 'remove', detail: ctx.uninstall ? 'linked by this kit' : 'linked by this kit; the hook is no longer in the source' });
      }
    }
  }
}

export function executeHook(action) {
  if (!isPlainFolderOrAbsent(action.dir)) throw new Error(`${action.dir} is no longer a plain folder; left alone`);
  if (action.op === 'write') return writeSettings(action);
  const state = linkState(action.path, action.adapter, action.source);
  if (state === 'foreign') throw new Error(CHANGED);
  return action.op === 'remove' ? removeHookLink(action, state) : createHookLink(action, state);
}

function createHookLink({ dir, path: file, source }, state) {
  if (state === 'current') return 'linked';
  fs.mkdirSync(dir, { recursive: true });
  if (state === 'absent') {
    try { fs.symlinkSync(source, file, 'file'); } catch (error) { throw symlinkError(error); }
    return 'linked';
  }
  // Replaced in one step: the old link may be registered already, and a missing hook can block every command.
  const temporary = temporaryName(file);
  try { fs.symlinkSync(source, temporary, 'file'); } catch (error) { throw symlinkError(error); }
  try { renameWithRetry(temporary, file); } catch (error) {
    fs.unlinkSync(temporary);
    throw error;
  }
  return 'linked';
}

function removeHookLink({ adapter, dir, config, name, path: file }, state) {
  const found = readSettings(config);
  if (found.blocked) throw new Error(`kept: ${config} ${found.blocked}, so whether it still runs this hook is unknown`);
  const user = eventUsing(found.tree, name, dir, adapter);
  if (user !== undefined) throw new Error(`kept: ${adapter.hooks.configFile} still runs it or may: see its entries under ${user}`);
  if (state !== 'absent') fs.unlinkSync(file);
  try { fs.rmdirSync(dir); } catch { /* not empty */ }
  return 'removed';
}

function temporaryName(file) {
  return path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`);
}

/** Writes the settings through a temporary file and a rename, as Freehand does, after backing up the current file. */
function writeSettings({ adapter, dir, path: config, wanted, digest }) {
  for (const hook of wanted) {
    if (linkState(hook.path, adapter, hook.source) !== 'current' || !fs.existsSync(hook.path)) {
      throw new Error(`not changed: the hook ${hook.path} is not in place`);
    }
  }
  const found = readSettings(config);
  if (found.blocked || found.digest !== digest) throw new Error(CHANGED);
  editEntries(found.tree, { wanted, dir, adapter });
  fs.mkdirSync(path.dirname(config), { recursive: true });
  const temporary = temporaryName(config);
  let backup = null;
  try {
    fs.writeFileSync(temporary, `${printTree(found.tree)}\n`, { flag: 'wx', mode: 0o600 });
    fs.chmodSync(temporary, found.mode);
    if (digest !== null) {
      const unused = uniqueBackupPath(config);
      fs.copyFileSync(config, unused, fs.constants.COPYFILE_EXCL);
      backup = unused; // only now this run's: another run can take the same name first, and that file is not ours to remove
    }
    // Freehand's own lock (flock) cannot be taken from Node.js, so the file is compared once more just before the rename.
    renameWithRetry(temporary, config, () => {
      const last = readSettings(config);
      if (last.blocked || last.digest !== digest) throw new Error(CHANGED);
    });
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    if (backup) fs.rmSync(backup, { force: true });
    throw error;
  }
  return backup ? `wrote (old file kept as ${backup})` : 'wrote';
}

/** Read-only checks for doctor: names, paths and states only, never a setting's value. */
export function auditHooks(adapter, home, sourceRoot) {
  const { dir, config } = placesOf(adapter, home);
  const errors = [];
  const warnings = [];
  let shipped = [];
  try { shipped = readHookSource(sourceRoot, adapter); } catch (error) { errors.push(error.message); }
  const found = readSettings(config);
  const registered = [];
  for (const { key: event, value } of memberOf(found.tree, 'hooks')?.value.members ?? []) {
    for (const entry of entriesOf(value)) {
      const file = exactFile(entry, event, adapter);
      const blocks = adapter.hooks.blocking.includes(event);
      if (file === null) {
        if (!mentionsFolder(entry, adapter)) continue;
        const effect = blocks ? ` If its file is gone, ${adapter.title} blocks every command.` : '';
        warnings.push(`${adapter.title} hook ${event}: an entry that is not the kit's mentions the kit's hooks folder. The kit does not check or change it.${effect}`);
        continue;
      }
      const status = hookFileStatus(file);
      const isKits = kitFile(entry, event, dir, adapter) !== null;
      if (isKits) registered.push({ event, name: path.basename(file), path: file, status });
      if (status !== 'ok') {
        const effect = blocks ? ` ${adapter.title} blocks every command until this is fixed.` : '';
        errors.push(`${adapter.title} hook ${event} is registered but its file is ${status}: ${file}.${effect}`);
      } else if (!isKits) {
        const isHere = isIn(file, dir);
        let next = '';
        if (!isHere) next = ' Remove the entry if this home should not run it.';
        // Between the two steps the hook is missing, and Freehand would refuse the second.
        else if (shipped.some((hook) => hook.event === event)) next = ` To use the source's hook instead, move that file away and run apply, both outside ${adapter.title}.`;
        warnings.push(`${adapter.title} hook ${event}: an entry runs a file ${isHere ? 'that is not the kit\'s' : 'in another home'}: ${file}. The kit does not check or change it.${next}`);
      }
    }
  }
  if (found.blocked && (!found.tree || shipped.length > 0 || registered.length > 0 || inspect(dir) !== null)) {
    warnings.push(`${adapter.title} hooks: ${config} ${found.blocked}, so the kit cannot change the hooks in it.`);
  }
  const unregistered = shipped.filter((hook) => !registered.some((item) => item.name === hook.name && isIn(item.path, dir))).map((hook) => hook.event);
  if (unregistered.length > 0) {
    const next = isEphemeralSource(sourceRoot) ? 'Apply registers none from this source, which may be deleted: use a folder that stays.' : 'Run apply.';
    warnings.push(`${adapter.title} hooks in the source are not registered: ${unregistered.join(', ')}. ${next}`);
  }
  let names = [];
  try { names = fs.readdirSync(home); } catch { /* no home */ }
  for (const name of names.filter((item) => item.startsWith(`.${path.basename(config)}.`) && item.endsWith('.tmp'))) {
    warnings.push(`${adapter.title}: ${name} beside ${config} was left by an interrupted write (or one is running now). It can hold a copy of the settings, secrets included; the kit does not delete it.`);
  }
  return { report: { harness: adapter.id, title: adapter.title, config, registered, unregistered }, warnings, errors };
}

function hookFileStatus(file) {
  if (inspect(file) === null) return 'missing';
  try {
    if (!fs.statSync(file).isFile()) return 'not a regular file';
    return isExecutable(file) ? 'ok' : 'not executable';
  } catch (error) { return error.code === 'ENOENT' ? 'a broken link' : 'unreadable'; }
}
