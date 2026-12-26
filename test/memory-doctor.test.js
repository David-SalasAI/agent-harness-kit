// Behavioral tests for the memory pack, cross-harness-memory skill, src/memory.js, and read-only doctor audits.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.js';
import { ANTIGRAVITY_WARN_TOKENS } from '../src/doctor.js';
import { walk } from '../src/files.js';
import {
  auditClaudeAutoMemory,
  auditMcpMemorySplitBrain,
  auditMemoryStore,
  encodeClaudeProjectPath,
  parseMemoryFrontmatter,
} from '../src/memory.js';
import { removeLink } from '../src/ownership.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function removeScratch(root) {
  if (!fs.existsSync(root)) return;
  for (const entry of walk(root).reverse()) if (entry.type === 'link') removeLink(path.join(root, entry.path));
  fs.rmSync(root, { recursive: true, force: true });
}

function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-kit-mem-'));
  t.after(() => removeScratch(root));
  const home = path.join(root, 'home');
  for (const dir of ['.claude', '.codex', '.copilot', path.join('.gemini', 'antigravity'), '.hermes']) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
  }
  return { root, home };
}

function cli(home, args) {
  let out = '';
  let err = '';
  const code = run([...args, '--home', home, '--json'], {
    env: {}, osHome: home, cwd: home, stdout: (text) => { out += text; }, stderr: (text) => { err += text; },
  });
  return { code, out, err, data: out && out.trimStart().startsWith('{') ? JSON.parse(out) : null };
}

test('cross-harness-memory skill has short frontmatter and teaches 3-layer Markdown memory model', () => {
  const skillPath = path.join(REPO, 'skills', 'cross-harness-memory', 'SKILL.md');
  const text = fs.readFileSync(skillPath, 'utf8');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  assert.ok(fm, 'SKILL.md must have frontmatter');
  const desc = /^description:\s*(.+)$/m.exec(fm[1]);
  assert.ok(desc && desc[1].length <= 220, 'description must stay short for Antigravity budget');
  assert.match(text, /\.agents\/memory\/MEMORY\.md/);
  assert.match(text, /\.local\/memory\/MEMORY\.md/);
  assert.match(text, /HANDOFF\.md/);
  assert.match(text, /decision.*gotcha.*preference.*reference/i);
  assert.match(text, /verify/i);
  assert.match(text, /no secrets/i);
});

test('parseMemoryFrontmatter validates name, type, BOM, and real calendar dates', () => {
  const ok = parseMemoryFrontmatter('---\nname: db-setup\ntype: decision\nupdated: 2026-12-26\n---\nBody.\n');
  assert.equal(ok.ok, true);
  assert.equal(ok.fields.type, 'decision');

  const bomOk = parseMemoryFrontmatter('\uFEFF---\nname: bom-topic\ntype: gotcha\nupdated: 2026-12-26\n---\nBody.\n');
  assert.equal(bomOk.ok, true);

  assert.equal(parseMemoryFrontmatter('# No frontmatter\n').ok, false);
  assert.equal(parseMemoryFrontmatter('---\nname: \ntype: gotcha\nupdated: 2026-12-26\n---\n').ok, false);
  assert.equal(parseMemoryFrontmatter('---\nname: x\ntype: random\nupdated: 2026-12-26\n---\n').ok, false);
  assert.equal(parseMemoryFrontmatter('---\nname: x\ntype: reference\nupdated: 2026-02-31\n---\n').ok, false);
  assert.equal(parseMemoryFrontmatter('---\nname: x\ntype: reference\nupdated: 2026-13-01\n---\n').ok, false);

  // Raw frontmatter lines, keys, and invalid values must NEVER be echoed into error messages.
  const secretLeak = parseMemoryFrontmatter('---\nSECRET_API_KEY=sk-live-12345\nname: x\ntype: sk-type-leak\nupdated: sk-date-leak\n---\n');
  assert.equal(secretLeak.ok, false);
  const joined = secretLeak.errors.join(' | ');
  assert.equal(joined.includes('sk-live-12345'), false);
  assert.equal(joined.includes('sk-type-leak'), false);
  assert.equal(joined.includes('sk-date-leak'), false);
  assert.match(joined, /malformed frontmatter at line 2/);
});

test('personal memory auto-detect, explicit --memory validation, links, line budget, frontmatter, and non-leakage', (t) => {
  const { root, home } = sandbox(t);
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'roles'), { recursive: true });
  fs.mkdirSync(path.join(source, 'skills', 'demo'), { recursive: true });
  fs.mkdirSync(path.join(source, 'memory'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'roles', 'runner.md'), path.join(source, 'roles', 'runner.md'));
  fs.writeFileSync(path.join(source, 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: Demo.\n---\nBody.\n');

  const secretBody = 'TOP-SECRET-MEMORY-BODY-98765';
  const validIndex = [
    '# Personal Memory',
    '- [Good](good-topic.md)',
    '- [DotDot](..notes.md)',
    '- [Paren](note(1).md)',
    '- [Angle](<my topic.md>)',
    '- Example inline code: `[ignore](inline-code.md)`',
    '- Multi-backtick: ``foo `[ignore](nested-code.md)` bar``',
    '- [External](https://example.com)',
    '- [Anchor](#top)',
    '```md',
    '- [Ignore](not-a-real-file.md)',
    '```',
  ];
  fs.writeFileSync(path.join(source, 'memory', 'MEMORY.md'), validIndex.join('\n') + '\n');
  fs.writeFileSync(
    path.join(source, 'memory', 'good-topic.md'),
    `---\nname: good-topic\ntype: preference\nupdated: 2026-12-26\n---\n${secretBody}\n`,
  );
  fs.writeFileSync(path.join(source, 'memory', '..notes.md'), '---\nname: dotdot\ntype: reference\nupdated: 2026-12-26\n---\n');
  fs.writeFileSync(path.join(source, 'memory', 'note(1).md'), '---\nname: paren\ntype: reference\nupdated: 2026-12-26\n---\n');
  fs.writeFileSync(path.join(source, 'memory', 'my topic.md'), '---\nname: spaced\ntype: reference\nupdated: 2026-12-26\n---\n');
  // Lowercase handoff.md must be excluded from topic frontmatter checks
  fs.writeFileSync(path.join(source, 'memory', 'handoff.md'), '# Handoff\n');

  const clean = cli(home, ['doctor', '--source', source]);
  assert.equal(clean.code, 0, clean.err);
  assert.equal(clean.data.warnings.length, 0, clean.data.warnings.join('\n'));
  assert.equal(clean.data.memory.personal.status, 'ok');
  assert.equal(clean.data.memory.personal.topicCount, 4);
  assert.equal(clean.out.includes(secretBody), false, 'doctor JSON must never leak memory body');

  let textOut = '';
  const textCode = run(['doctor', '--source', source, '--home', home], {
    env: {}, osHome: home, cwd: home, stdout: (s) => { textOut += s; }, stderr: () => {},
  });
  assert.equal(textCode, 0);
  assert.match(textOut, /^Memory$/m);
  assert.equal(textOut.includes(secretBody), false);

  // Explicit --memory directory -> exit 2; missing -> exit 1
  assert.equal(cli(home, ['doctor', '--memory', source]).code, 2);
  const missingMem = cli(home, ['doctor', '--memory', path.join(root, 'missing.md')]);
  assert.equal(missingMem.code, 1);
  assert.ok(missingMem.data.errors.some((e) => e.includes('Personal memory file not found')));

  // Exactly 150 lines with trailing newline must NOT warn
  const exact150 = Array.from({ length: 150 }, (_, i) => `- line ${i + 1}`).join('\n') + '\n';
  fs.writeFileSync(path.join(source, 'memory', 'MEMORY.md'), exact150);
  const atLimit = cli(home, ['doctor', '--source', source]);
  assert.equal(atLimit.data.memory.personal.lines, 150);
  assert.equal(atLimit.data.warnings.some((w) => w.includes('lines (> 150)')), false);

  // Broken link, traversal link, Windows absolute path, invalid frontmatter, and 151+ lines
  const badLines = [
    '# Personal Memory',
    '- ```foo` bar inline not a fence',
    '- stray `backtick',
    '```',
    'code',
    '```',
    '- [UnclosedAngle](<good-topic.md> see [Missing](missing-topic.md)',
    '- [TitleParen](<title-missing.md> "title (1)")',
    '- [SingleTitle](<single-missing.md> \'it\\\'s (1)\')',
    '- Not code: \\`[Escaped](escaped-missing.md)\\`',
    '- [Traversal](../outside.md)',
    '- [WinAbs](C:\\Windows\\win.ini)',
    '- closing stray `backtick',
    ...Array.from({ length: 150 }, (_, i) => `- filler ${i}`),
  ];
  fs.writeFileSync(path.join(source, 'memory', 'MEMORY.md'), badLines.join('\n') + '\n');
  fs.writeFileSync(path.join(source, 'memory', 'bad-topic.md'), '---\nname: bad\ntype: bogus\nupdated: 2026-02-31\n---\n');
  fs.writeFileSync(path.join(source, 'outside.md'), 'nope\n');

  const warned = cli(home, ['doctor', '--source', source]);
  assert.equal(warned.code, 0, warned.err);
  const p = warned.data.memory.personal;
  assert.ok(p.lines > 150);
  assert.deepEqual(p.brokenLinks.map((b) => b.link), ['missing-topic.md', 'title-missing.md', 'single-missing.md', 'escaped-missing.md', '../outside.md', 'C:\\Windows\\win.ini']);
  assert.equal(p.invalidTopics.length, 1);
  assert.equal(p.invalidTopics[0].file, 'bad-topic.md');
  assert.ok(warned.data.warnings.some((w) => w.includes('missing-topic.md')));
  assert.ok(warned.data.warnings.some((w) => w.includes('escapes the memory directory')));
  assert.ok(warned.data.warnings.some((w) => w.includes('invalid frontmatter')));
  assert.ok(warned.data.warnings.some((w) => w.includes('lines (> 150)')));

  assert.equal(auditMemoryStore(path.join(root, 'absent.md')).status, 'absent');
});

test('personal memory handles broken symlinks and symlink-escape links safely', (t) => {
  const { root, home } = sandbox(t);
  const memDir = path.join(root, 'sym-mem');
  fs.mkdirSync(memDir, { recursive: true });
  const outsideFile = path.join(root, 'secret-outside.md');
  fs.writeFileSync(outsideFile, 'outside\n');
  const escapeLink = path.join(memDir, 'escape.md');
  try {
    fs.symlinkSync(outsideFile, escapeLink, 'file');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip(`file symlinks need Developer Mode or elevation here (${error.code})`);
    return;
  }
  const index = path.join(memDir, 'MEMORY.md');
  fs.writeFileSync(index, '# Sym\n- [Esc](escape.md)\n');
  const res = auditMemoryStore(index, { label: 'sym' });
  assert.equal(res.brokenLinks.length, 1);
  assert.equal(res.brokenLinks[0].reason, 'escapes memory directory');

  // Broken symlink passed to --memory -> exit 1
  const brokenPtr = path.join(root, 'broken-mem.md');
  const gone = path.join(root, 'gone.md');
  fs.writeFileSync(gone, 'x\n');
  fs.symlinkSync(gone, brokenPtr, 'file');
  fs.unlinkSync(gone);
  const doc = cli(home, ['doctor', '--memory', brokenPtr]);
  assert.equal(doc.code, 1);
  assert.equal(doc.data.memory.personal.status, 'broken-link');
});

test('repo-level .agents/memory and .local/memory checks cover .gitignore, negation, info/exclude, and linked worktrees', (t) => {
  const { root, home } = sandbox(t);
  const reposRoot = path.join(root, 'repos');

  const privRepo = path.join(reposRoot, 'priv-repo');
  fs.mkdirSync(path.join(privRepo, '.agents', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(privRepo, '.agents', 'memory', 'MEMORY.md'), '# Priv\n- [D](dec.md)\n');
  fs.writeFileSync(path.join(privRepo, '.agents', 'memory', 'dec.md'), '---\nname: dec\ntype: decision\nupdated: 2026-12-26\n---\n');

  const unignoredRepo = path.join(reposRoot, 'unignored-repo');
  fs.mkdirSync(path.join(unignoredRepo, '.git', 'info'), { recursive: true });
  fs.mkdirSync(path.join(unignoredRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(unignoredRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  const ignoredRepo = path.join(reposRoot, 'ignored-repo');
  fs.mkdirSync(path.join(ignoredRepo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(ignoredRepo, '.gitignore'), '.local/**\n');
  fs.mkdirSync(path.join(ignoredRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(ignoredRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  // Negation re-includes MEMORY.md -> must warn
  const negatedRepo = path.join(reposRoot, 'negated-repo');
  fs.mkdirSync(path.join(negatedRepo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(negatedRepo, '.gitignore'), '.local/\n!.local/memory/\n');
  fs.mkdirSync(path.join(negatedRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(negatedRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  // Negation re-includes *.md inside .local/memory/ -> must warn
  const negatedMdRepo = path.join(reposRoot, 'negated-md-repo');
  fs.mkdirSync(path.join(negatedMdRepo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(negatedMdRepo, '.gitignore'), '.local/memory/*\n!.local/memory/*.md\n');
  fs.mkdirSync(path.join(negatedMdRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(negatedMdRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  // Topic exposed even when MEMORY.md is re-ignored -> must warn
  const topicExposedRepo = path.join(reposRoot, 'topic-exposed-repo');
  fs.mkdirSync(path.join(topicExposedRepo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(topicExposedRepo, '.gitignore'), '.local/memory/*\n!.local/memory/topic.md\n.local/memory/MEMORY.md\n');
  fs.mkdirSync(path.join(topicExposedRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(topicExposedRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  // Root-anchored !/*.md does NOT expose .local/memory/*.md -> must pass
  const rootAnchoredRepo = path.join(reposRoot, 'root-anchored-repo');
  fs.mkdirSync(path.join(rootAnchoredRepo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(rootAnchoredRepo, '.gitignore'), '.local/memory/*\n!/*.md\n');
  fs.mkdirSync(path.join(rootAnchoredRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(rootAnchoredRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  // Recursive negation under .local/ -> must warn
  const recNegRepo = path.join(reposRoot, 'rec-neg-repo');
  fs.mkdirSync(path.join(recNegRepo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(recNegRepo, '.gitignore'), '.local/\n!.local/**/*\n');
  fs.mkdirSync(path.join(recNegRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(recNegRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  // Root-anchored !/* after .local/ exposes top-level .local/ -> must warn
  const topNegRepo = path.join(reposRoot, 'top-neg-repo');
  fs.mkdirSync(path.join(topNegRepo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(topNegRepo, '.gitignore'), '.local/\n!/*\n');
  fs.mkdirSync(path.join(topNegRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(topNegRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  const excludedRepo = path.join(reposRoot, 'excluded-repo');
  fs.mkdirSync(path.join(excludedRepo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(excludedRepo, '.git', 'info', 'exclude'), '.local/memory/\n');
  fs.mkdirSync(path.join(excludedRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(excludedRepo, '.local', 'memory', 'MEMORY.md'), '# Local\n');

  // Linked Git worktree (.git file -> gitdir -> commondir -> info/exclude) -> clean
  const commonGit = path.join(root, 'common-git');
  const wtGitDir = path.join(commonGit, 'worktrees', 'wt1');
  fs.mkdirSync(path.join(commonGit, 'info'), { recursive: true });
  fs.mkdirSync(wtGitDir, { recursive: true });
  fs.writeFileSync(path.join(commonGit, 'info', 'exclude'), '.local/memory/\n');
  fs.writeFileSync(path.join(wtGitDir, 'commondir'), '../..\n');
  const worktreeRepo = path.join(reposRoot, 'worktree-repo');
  fs.mkdirSync(path.join(worktreeRepo, '.local', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(worktreeRepo, '.git'), `gitdir: ${wtGitDir}\n`);
  fs.writeFileSync(path.join(worktreeRepo, '.local', 'memory', 'MEMORY.md'), '# WT Local\n');

  const doc = cli(home, ['doctor', '--repo-roots', reposRoot]);
  assert.equal(doc.code, 0, doc.err);
  assert.equal(doc.data.memory.repos.length, 11, 'repos without AGENTS.md/CLAUDE.md must still be audited');
  const notIgnored = doc.data.warnings.filter((w) => w.includes('not ignored'));
  assert.equal(notIgnored.length, 6, notIgnored.join('\n'));
  assert.ok(notIgnored.some((w) => w.includes('unignored-repo')));
  assert.ok(notIgnored.some((w) => w.includes('negated-repo')));
  assert.ok(notIgnored.some((w) => w.includes('negated-md-repo')));
  assert.ok(notIgnored.some((w) => w.includes('topic-exposed-repo')));
  assert.ok(notIgnored.some((w) => w.includes('rec-neg-repo')));
  assert.ok(notIgnored.some((w) => w.includes('top-neg-repo')));
});

test('Claude auto-memory audit flags oversized, duplicates, overlap, and prefix-scoped orphans only', (t) => {
  const { root, home } = sandbox(t);
  const reposRoot = path.join(root, 'repos');
  const activeRepo = path.join(reposRoot, 'active-app');
  fs.mkdirSync(path.join(activeRepo, '.agents', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(activeRepo, '.agents', 'memory', 'MEMORY.md'), '# Active\n');

  const projectsDir = path.join(home, '.claude', 'projects');
  const activeKey = encodeClaudeProjectPath(activeRepo);
  const altKey = activeKey.startsWith(activeKey[0].toLowerCase())
    ? activeKey[0].toUpperCase() + activeKey.slice(1)
    : activeKey[0].toLowerCase() + activeKey.slice(1);
  const altMem = path.join(projectsDir, altKey, 'memory');
  fs.mkdirSync(altMem, { recursive: true });
  for (let i = 0; i < 11; i++) fs.writeFileSync(path.join(altMem, `note-${i}.md`), 'note\n');

  const activeMem = path.join(projectsDir, activeKey, 'memory');
  fs.mkdirSync(activeMem, { recursive: true });
  fs.writeFileSync(path.join(activeMem, 'MEMORY.md'), '# Variant\n');
  const variantEntries = fs.readdirSync(projectsDir).filter((n) => n.toLowerCase() === activeKey.toLowerCase());

  const orphanKey = encodeClaudeProjectPath(path.join(reposRoot, 'deleted-app'));
  fs.mkdirSync(path.join(projectsDir, orphanKey, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(projectsDir, orphanKey, 'memory', 'MEMORY.md'), '# Old\n');

  const outsideKey = encodeClaudeProjectPath(path.join(root, 'other-workspace', 'some-repo'));
  fs.mkdirSync(path.join(projectsDir, outsideKey, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(projectsDir, outsideKey, 'memory', 'MEMORY.md'), '# Outside\n');

  const winAudit = auditClaudeAutoMemory(path.join(home, '.claude'), { repoDirs: [activeRepo], repoRoots: [reposRoot], platform: 'win32' });
  const activeEntry = winAudit.folders.find((f) => f.key.toLowerCase() === activeKey.toLowerCase());
  assert.equal(activeEntry.matchedRepo, activeRepo);
  assert.equal(activeEntry.oversized, true);
  assert.equal(activeEntry.overlap, true);
  assert.equal(activeEntry.orphaned, false);
  if (variantEntries.length >= 2) {
    assert.equal(activeEntry.duplicate, true);
    assert.ok(winAudit.warnings.some((w) => w.includes('case-variant')));
  }
  assert.equal(winAudit.folders.find((f) => f.key === orphanKey).orphaned, true);
  assert.equal(winAudit.folders.find((f) => f.key === outsideKey).orphaned, false);
});

test('MCP MEMORY_FILE_PATH handles TOML scoping, inline env, quotes, ~ expansion, split-brain, and non-leakage', (t) => {
  const { root, home } = sandbox(t);
  const homes = {
    claude: path.join(home, '.claude'),
    codex: path.join(home, '.codex'),
    copilot: path.join(home, '.copilot'),
    antigravity: path.join(home, '.gemini'),
  };
  const secretKey = 'SK-SUPER-SECRET-TOKEN-DO-NOT-LEAK';

  assert.equal(auditMcpMemorySplitBrain({ home, homes }).splitBrain, false);
  assert.deepEqual(auditMcpMemorySplitBrain({ home, homes }).warnings, []);

  // ~/ expansion in Codex must align with <home>/mem.json in Claude; unrelated sections must be ignored!
  const sharedInHome = path.join(home, 'mem.json');
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({
    mcpServers: { memory: { env: { MEMORY_FILE_PATH: sharedInHome, API_KEY: secretKey } } },
  }));
  const codexToml = [
    '[profiles.dev]',
    'MEMORY_FILE_PATH = "/should/be/ignored.json"',
    '[mcp_servers.memory.env] # header comment',
    'MEMORY_FILE_PATH = "~/mem.json"',
    `API_KEY = "${secretKey}"`,
    '[other_section]',
    'MEMORY_FILE_PATH = "/also/ignored.json"',
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(homes.codex, 'config.toml'), codexToml);
  const aligned = auditMcpMemorySplitBrain({ home, homes });
  assert.equal(aligned.configuredCount, 2);
  assert.equal(aligned.splitBrain, false);
  assert.deepEqual(aligned.warnings, []);

  // Inline/multiline/unclosed/malformed TOML strings must NOT extract or leak!
  const spoofedToml = [
    '[other]',
    'bad = "unclosed',
    'x = """',
    '[mcp_servers.fake.env]',
    'MEMORY_FILE_PATH = "SECRET-UNCLOSED-DESYNC"',
    '"""',
    '[mcp_servers.svc]',
    'env = { API_KEY = "tok, MEMORY_FILE_PATH = \'SECRET-FRAGMENT-XYZ\'" }',
    'env = { A = "1" } + , MEMORY_FILE_PATH = "SECRET-MALFORMED-BRACE" , { }',
    '[mcp_servers.triple]',
    'env = { API_KEY = """foo"bar, MEMORY_FILE_PATH = \'SECRET-TRIPLE-LEAK\', x="y""" }',
    '[mcp_servers.multi.env]',
    'API_KEY = """',
    'MEMORY_FILE_PATH = "SECRET-MULTILINE-BASIC"',
    '"""',
    "NOTE = '''",
    'MEMORY_FILE_PATH = "SECRET-MULTILINE-LITERAL"',
    "'''",
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(homes.codex, 'config.toml'), spoofedToml);
  const spoofCheck = auditMcpMemorySplitBrain({ home, homes });
  assert.equal(spoofCheck.entries.some((e) => e.value.includes('SECRET-')), false);
  assert.equal(spoofCheck.splitBrain, false);

  // Dotted TOML key env.MEMORY_FILE_PATH and quoted "env" inline table under [mcp_servers.<name>] must be detected
  fs.writeFileSync(path.join(homes.codex, 'config.toml'), '[mcp_servers.dotted]\nenv.MEMORY_FILE_PATH = "/dotted/mem.json"\n[mcp_servers.quoted]\n"env" = { MEMORY_FILE_PATH = "/quoted/mem.json" }\n');
  const dottedCheck = auditMcpMemorySplitBrain({ home, homes });
  assert.equal(dottedCheck.splitBrain, true);
  assert.ok(dottedCheck.entries.some((e) => e.server === 'dotted' && e.value === '/dotted/mem.json'));
  assert.ok(dottedCheck.entries.some((e) => e.server === 'quoted' && e.value === '/quoted/mem.json'));

  // BOM-prefixed JSON config must still be read and aligned/detected
  const bomClaude = '\uFEFF' + JSON.stringify({
    mcpServers: { memory: { env: { MEMORY_FILE_PATH: sharedInHome, API_KEY: secretKey } } },
  });
  fs.writeFileSync(path.join(home, '.claude.json'), bomClaude);

  // Inline env table with apostrophe in path must be detected as split-brain
  const apostropheToml = [
    '[mcp_servers.inline_srv]',
    `env = { MEMORY_FILE_PATH = "/tmp/o'brien/mem.json", API_KEY = "${secretKey}" }`,
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(homes.codex, 'config.toml'), apostropheToml);
  const inlineSplit = auditMcpMemorySplitBrain({ home, homes });
  assert.equal(inlineSplit.splitBrain, true);
  assert.ok(inlineSplit.entries.some((e) => e.server === 'inline_srv' && e.value === "/tmp/o'brien/mem.json"));

  // Divergent path in Copilot + secret non-leakage through CLI doctor
  const otherPath = path.join(root, 'other-mem.json');
  fs.writeFileSync(path.join(homes.copilot, 'mcp-config.json'), JSON.stringify({
    mcpServers: { memory: { env: { MEMORY_FILE_PATH: otherPath, API_KEY: secretKey } } },
  }));
  const doc = cli(home, ['doctor']);
  assert.equal(doc.code, 0, doc.err);
  assert.equal(doc.data.memory.mcpSplitBrain.splitBrain, true);
  assert.ok(doc.data.warnings.some((w) => w.includes('split-brain')));
  assert.equal(doc.out.includes(secretKey), false, 'doctor JSON must never leak unrelated env vars');
});

test('doctor stays well below Antigravity startup customization ceiling with memory pack enabled', (t) => {
  const { home } = sandbox(t);
  const doc = cli(home, ['doctor']);
  assert.equal(doc.code, 0, doc.err);
  assert.ok(doc.data.antigravity.startupTokens < ANTIGRAVITY_WARN_TOKENS);
});
