// Claude Code. Agent files: Markdown with YAML front matter (name, description, model, effort, tools, disallowedTools).
import path from 'node:path';
import { isGeneratedMarkdown, quoted, renderMarkdownAgent, yamlScalar } from '../format.js';

export default {
  id: 'claude',
  title: 'Claude Code',
  homeEnv: 'CLAUDE_CONFIG_DIR',
  homeDirName: '.claude',
  agentExtension: '.md',
  roleKeys: ['tools', 'disallowed-tools'],
  globalInstructions: { file: 'CLAUDE.md', mode: 'claude-import' },
  headless: {
    binary: 'claude',
    readOnly: 'tool-filter',
    verified: '2026-12-31 (2.1.347 --help)',
    billingMode: 'subscription-or-api',
    meteredEnvVars: ['ANTHROPIC_API_KEY'],
    billingSummary: 'uses your Claude subscription quota via OAuth/keychain by default; ANTHROPIC_API_KEY or --bare (omitted here) switches to pay-per-token API billing',
    readOnlyNote: 'tool filter + plan mode (--permission-mode plan --permission-prompts none --disallowedTools Write,Edit,NotebookEdit); prompt-enforced, not an OS sandbox',
    caveats: ['Do not add --bare unless you intend pay-per-token ANTHROPIC_API_KEY billing; --bare skips OAuth/keychain login.'],
    cliModel(model) {
      return model && model !== 'inherit' ? model : null;
    },
    reviewCommand({ model, effort, quote = (v) => v }) {
      const cliModel = model && model !== 'inherit' ? model : null;
      return [
        'claude -p',
        cliModel ? `--model ${quote(cliModel)}` : null,
        effort ? `--effort ${quote(effort)}` : null,
        '--permission-mode plan --permission-prompts none --disallowedTools Write,Edit,NotebookEdit --no-session-persistence --output-format text "<brief>"',
      ].filter(Boolean).join(' ');
    },
  },

  locations({ scope, home, project }) {
    const base = scope === 'project' ? path.join(project, '.claude') : home;
    return { agentsDir: path.join(base, 'agents'), skillsDir: path.join(base, 'skills') };
  },

  render({ role, model, effort }) {
    const own = role.harness.claude ?? {};
    return renderMarkdownAgent([
      ['name', quoted(role.name)],
      ['description', quoted(role.description)],
      ['model', model && yamlScalar(model)],
      ['effort', effort && yamlScalar(effort)],
      ['tools', own.tools && yamlScalar(own.tools)],
      ['disallowedTools', own['disallowed-tools'] && yamlScalar(own['disallowed-tools'])],
    ], role.name, role.body);
  },

  isGenerated: isGeneratedMarkdown,
};
