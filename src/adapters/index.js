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
// Optional:
//   installMarkers  folders inside the home, one of which must exist for the harness to count as installed when the home
//                   was not named by --<id>-home (Antigravity: ~/.gemini alone is also Gemini CLI's home)
//   experimental    a note appended to the detail of every planned agent file while the format awaits a live check
//   defaultHome({ home, platform, env }) -> the harness's default home when it is not ~/<homeDirName> (ignored under --home)
//   defaultHomeHint(platform) -> that default as the help text shows it
//   homeFromEnv(value, { home, platform, env }) -> the home its variable names, or undefined when the harness treats the
//                   value as unset; without it a set variable must be non-empty
//   userScopeOnly   true: a usage error at project scope when named with --harness, skipped when only implied
// Optional, for a harness with no per-role agent files (Hermes Agent):
//   bundle          { name, detail }: one file <agentsDir>/<name><agentExtension> for all roles, made by
//   renderBundle({ entries, skillsDir, mid }) -> file text; entries are { role, tier, model, effort }, mid is the mid tier
import claude from './claude.js';
import codex from './codex.js';
import copilot from './copilot.js';
import antigravity from './antigravity.js';
import hermes from './hermes.js';

export const adapters = [claude, codex, copilot, antigravity, hermes];
