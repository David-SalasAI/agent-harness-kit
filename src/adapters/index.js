// The adapter registry. A new harness is one module here plus one entry in tiers/defaults.json.
//
// An adapter is a plain object:
//   id              identifier used in the tier table, the override file and --harness (lower case, digits, hyphens)
//   title           display name
//   homeEnv         environment variable the harness itself uses to relocate its home, or null
//   homeDirName     the home folder's name under the user's home directory
//   agentExtension  file extension of an agent file; the file is <role><agentExtension>
//   roleKeys        role front matter keys it accepts, written in the role source as <id>-<key>
//   locations({ scope, home, project, agentsSkillsDir, userHome }) -> { agentsDir, skillsDir, extraSkillsDirs? }
//                   userHome is the user's home folder, for a harness whose folders depend on whether its home is the default;
//                   skillsDir is where the kit installs skills for this harness; extraSkillsDirs (optional) lists other
//                   skills folders the harness also reads, so they are kept while it is not being uninstalled
//   render({ role, model, effort }) -> file text; model and effort are null when not to be written
//   isGenerated(text, roleName) -> true only for a file this kit generated for exactly that role
// Optional:
//   globalInstructions { file, mode, maxChars? } where file is relative to the harness home and mode is 'symlink' or
//                   'claude-import'; maxChars is where the harness cuts the file off (doctor warns)
//   readsWhenInstalled  true: while unselected, it keeps a shared skills folder on uninstall only when its home exists, or
//                   at project scope its agents folder in the project holds something
//   roleProblem(roleName) -> why this harness cannot use a role of that name (the plan skips it), or null
//   hooks           { configFile, dir, events, blocking } for a harness that loads hooks only from its own JSON settings file
//                   (Freehand): <source>/hooks/<id>/<event>.* is linked into <home>/<dir> and registered in
//                   <home>/<configFile>; blocking lists the events whose failing hook stops commands (src/hooks.js)
//   installMarkers  folders inside the home, one of which must exist for the harness to count as installed when the home
//                   was not named by --<id>-home (Antigravity: ~/.gemini alone is also Gemini CLI's home)
//   skillsMode      'copy': the harness loads only real skill folders, so its skills folder always gets copies, whatever
//                   --skills asks for; skillsModeReason is the note shown with each such copy
//   defaultHome({ home, platform, env }) -> the harness's default home when it is not ~/<homeDirName> (ignored under --home)
//   defaultHomeHint(platform) -> that default as the help text shows it
//   homeFromEnv(value, { home, platform, env }) -> the home its variable names, or undefined when the harness treats the
//                   value as unset; without it a set variable must be non-empty
//   userScopeOnly   true: a usage error at project scope when named with --harness, skipped when only implied
// Optional, for a harness with no per-role agent files (Hermes Agent):
//   bundle          { name, detail }: one file <agentsDir>/<name><agentExtension> for all roles, made by
//   renderBundle({ entries, skillsDir, mid, crossLabReviewer? }) -> file text; entries are { role, tier, model, effort }, mid is the mid tier
// Optional, for cross-lab `reviewer` CLI routing (src/cross-lab.js):
//   headless        { binary, readOnly, verified, billingMode, meteredEnvVars, billingSummary, readOnlyNote, caveats,
//                   cliModel?(model), billingForModel?(model), reviewCommand({ model, effort, quote? }) }
// Optional, for a harness that receives everything as one plugin the kit owns (Antigravity):
//   plugin          { name, render() -> manifest text, isGenerated(text) -> true only for the kit's manifest,
//                   looksGenerated(text) -> true for a manifest that no longer parses but still names the kit }; locations
//                   then also returns pluginDir, holding <pluginDir>/plugin.json, and agentsDir and skillsDir inside it.
//                   The plugin folder is left alone entirely when its manifest is not the kit's (src/ownership.js)
import claude from './claude.js';
import codex from './codex.js';
import copilot from './copilot.js';
import antigravity from './antigravity.js';
import hermes from './hermes.js';
import freehand from './freehand.js';

export const adapters = [claude, codex, copilot, antigravity, hermes, freehand];
