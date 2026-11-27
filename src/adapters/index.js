// The adapter registry. A new harness is one module here plus one entry in tiers/defaults.json.
//
// An adapter is a plain object:
//   id              identifier used in the tier table, the override file and --harness (lower case, digits, hyphens)
//   title           display name
//   homeEnv         environment variable the harness itself uses to relocate its home, or null
//   homeDirName     the home folder's name under the user's home directory
//   agentExtension  file extension of an agent file; the file is <role><agentExtension>
//   roleKeys        role front matter keys it accepts, written in the role source as <id>-<key>
//   locations({ scope, home, project, agentsSkillsDir }) -> { agentsDir, skillsDir }
//   render({ role, model, effort }) -> file text; model and effort are null when not to be written
//   isGenerated(text, roleName) -> true only for a file this kit generated for exactly that role
import claude from './claude.js';
import codex from './codex.js';
import copilot from './copilot.js';

export const adapters = [claude, codex, copilot];
