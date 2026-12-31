// Freehand (microsoft/freehand). It has no subagent tool: each role becomes a slash command, a Markdown file whose text
// `/<role> <brief>` sends with $ARGUMENTS replaced by the brief, and a role runs as a process of its own:
// freehand --model M --effort E -p "/<role> <brief>". Freehand ignores the model and effort lines of a command file; they
// are there for whoever starts the role. Facts read from the v0.2.2 source on 30 December 2026 (docs/DESIGN.md, section 9).
import path from 'node:path';
import { isGeneratedMarkdown, quoted, renderMarkdownAgent, yamlScalar } from '../format.js';
import { samePath } from '../ownership.js';

const COMMAND_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const ARGUMENTS = '$ARGUMENTS';

export default {
  id: 'freehand',
  title: 'Freehand',
  homeEnv: 'FREEHAND_HOME',
  homeDirName: '.freehand',
  agentExtension: '.md',
  readsWhenInstalled: true,
  roleKeys: [],
  globalInstructions: { file: 'AGENTS.md', mode: 'symlink', maxChars: 40000 },
  headless: {
    binary: 'freehand',
    readOnly: 'none',
    verified: '2026-12-30 (v0.2.2 Linux live run)',
    billingMode: 'mixed',
    meteredEnvVars: [],
    billingSummary: 'Copilot OAuth draws from Copilot allowance (AI credits or legacy multipliers); direct API-key/BYOK providers bill per token',
    readOnlyNote: 'no built-in sandbox or approval prompt; declined turns still exit 0 (inspect final --json result.status). Only use inside a container or VM',
    caveats: ['An untrusted folder omits AGENTS.md and skills during headless runs.'],
    reviewCommand({ model, effort, quote = (v) => v }) {
      return [
        'freehand',
        model ? `--model ${quote(model)}` : null,
        effort ? `--effort ${quote(effort)}` : null,
        '--json -p "/reviewer <brief>"',
      ].filter(Boolean).join(' ');
    },
  },
  hooks: {
    configFile: 'config.json',
    dir: path.join('hooks', 'agent-harness-kit'),
    events: ['on_session_start', 'on_session_end', 'pre_bash', 'post_bash', 'post_turn'],
    blocking: ['pre_bash'],
  },

  locations({ scope, home, project, agentsSkillsDir, userHome }) {
    if (scope === 'project') {
      return { agentsDir: path.join(project, '.freehand', 'commands'), skillsDir: path.join(project, '.agents', 'skills') };
    }
    // Freehand reads the shared skills folder only when its home is the default one.
    const isDefault = userHome !== undefined && samePath(home, path.join(userHome, '.freehand'));
    return { agentsDir: path.join(home, 'commands'), skillsDir: isDefault ? agentsSkillsDir : path.join(home, 'skills') };
  },

  roleProblem(name) {
    return COMMAND_NAME.test(name) ? null
      : `role "${name}": a Freehand command name has at most 40 characters (lower-case letters, digits, "-" and "_"); no command was written`;
  },

  render({ role, model, effort }) {
    const problem = this.roleProblem(role.name);
    if (problem) throw new Error(problem);
    return renderMarkdownAgent([
      ['description', quoted(role.description)],
      ['model', model && yamlScalar(model)],
      ['effort', effort && yamlScalar(effort)],
    ], role.name, role.body.includes(ARGUMENTS) ? role.body : `${role.body}\n\n${ARGUMENTS}`);
  },

  isGenerated: isGeneratedMarkdown,
};
