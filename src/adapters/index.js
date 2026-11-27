// The adapter registry. A new harness is one module here plus one entry in tiers/defaults.json.
//
// An adapter is a plain object:
//   id              identifier used in the tier table, the override file and --harness (lower case, digits, hyphens)
//   title           display name
//   homeEnv         environment variable the harness itself uses to relocate its home, or null
//   homeDirName     the home folder's name under the user's home directory
//   agentExtension  file extension of an agent file; the file is <role><agentExtension>
//   roleKeys        role front matter keys it accepts, written in the role source as <id>-<key>
//   locations({ scope, home, project, agentsSkillsDir }) -> { agentsDir, skillsDir, extraSkillsDirs? }
//                   skillsDir is where the kit installs skills for this harness; extraSkillsDirs (optional) lists other
//                   skills folders the harness also reads, so they are kept while it is not being uninstalled
//   render({ role, model, effort }) -> file text; model and effort are null when not to be written
//   isGenerated(text, roleName) -> true only for a file this kit generated for exactly that role
// Optional, for a harness with no per-role agent files (Hermes Agent):
//   defaultHome({ home, platform, env }) -> the harness's default home when it is not ~/<homeDirName> (ignored under --home)
//   userScopeOnly   true: skipped at project scope (an error when named with --harness)
//   bundle          { name, detail }: one file <agentsDir>/<name><agentExtension> for all roles, made by
//   renderBundle({ entries, skillsDir, mid }) -> file text; entries are { role, tier, model, effort }, mid is the mid tier
import claude from './claude.js';
import codex from './codex.js';
import copilot from './copilot.js';
import antigravity from './antigravity.js';
import hermes from './hermes.js';

export const adapters = [claude, codex, copilot, antigravity, hermes];
