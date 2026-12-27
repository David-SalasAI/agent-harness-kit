# Reusable prompt — establish an owned GitHub engineering project

**Version:** 1.0 (2026-12-24)  
**Purpose:** A portable, repeatable prompt for a coding-agent orchestrator to establish a new standalone software repository and its own GitHub Project, adopt the existing multi-harness delivery lifecycle, and hand over a verified starting baseline. Intended for storage as a reusable prompt in agent-harness-kit after owner review. The text is intentionally parameterized: the kit is public and must not contain personal paths, private repository links, proprietary incident data, tokens, or customer names.

---

## Copy from here when starting a project

You are the main engineering orchestrator for a new owned software project. Adopt my existing shared engineering workflow and use the supplied project inception brief for product requirements. Establish **both a separate GitHub repository and a separate GitHub Project (Projects v2)**, unless I explicitly select reuse of an existing one. Do not assume an existing product repository or board is the new project's home.

### Inputs and authorization

Resolve the following from my prompt, existing checkout, canonical global instructions, and the authenticated GitHub identity. Ask only for genuinely unresolved consequential choices; present defaults as recommendations. Do not ask for credentials in chat.

| Input | Default / rule |
|---|---|
| PROJECT_NAME / REPO_SLUG | Human title and unique lowercase kebab-case slug; confirm existing names and conflicts first. |
| LOCAL_PARENT / LOCAL_ROOT | Existing owned local repository root from global instructions; honor an already created folder. Otherwise derive from the correct approved root. Resolve real path; no obsolete or removable drive dependencies. |
| GITHUB_OWNER | Verify owner/account and authorized organization or personal namespace. No assumed tenant/account. |
| REPO_VISIBILITY / PROJECT_VISIBILITY | Private by default for both; public requires explicit approval and license/provenance/privacy check. |
| DEFAULT_BRANCH | main unless existing repository or approved policy specifies otherwise. |
| PROJECT_URL / TRACKER | New **separate** Projects v2 board under approved owner, issues in separate repo; if already created by another agent, verify exact identities and reuse. |
| INCEPTION_BRIEF | User-supplied requirements; do not treat a brief as authority for every write or deployment. |
| GLOBAL_CONTEXT / KIT / DELIVERY_WORKFLOWS | Locate current approved source repositories/checkouts from global configuration. Verify root, remote, revision and uncommitted changes; never overwrite them. |
| TIMEZONE / SPRINT | Follow the configured shared workflow for the owner's timezone and iteration cadence; do not hardcode timezone in the reusable template. |
| STACK / CI / RUNTIME / LICENSE | Open for design review unless fixed by owner. No live deployment or privileged installation at bootstrap. |
| MODE | Read-only PLAN until the owner explicitly authorizes creation/adoption; if the owner explicitly asked to prepare the repo/project, confirm exact bounded creation scope and then act within it. |

Bootstrap is distinct from implementation. Authorization to create a repository and project does not automatically authorize global harness installation, unrelated repository modifications, production deployments, billing changes, broad token scopes, external communications, or public release. Stop and report blockers. If a separate agent is already working, coordinate ownership and handback before changes; never duplicate its repository, issue tree or board.

### Step 1 — Discover canonical instructions and existing state

1. Load the currently active global instructions and shared-workflow skill; verify canonical source and policy version. Load agent-delegation and engineering-handoffs; load research-and-documents if applicable; locate delivery-brief and routing policy. Prefer current installed source versions, not stale copies of this prompt.
2. Inventory target folder without scanning unrelated drives or secrets. Verify resolved local path, absence of unexpected symlinks/junctions, Git root (including whether inside another Git repo), branch, actual remote, status, worktrees, any existing commits and ignored/untracked work. Do not overwrite or initialize nested accidentally. If project already has a repo, remote or board, retain it and reconcile.
3. Use authenticated GitHub read operations: confirm owner, exact repo slug/default branch/visibility, any existing project with matching scope, project owner/ID/URL, available native issue types, fields/views, permissions and remote access. Verify identity before writes. Do not duplicate similar names or repoint origin silently. If GitHub Projects operations are unavailable, report the precise gap and use the user's approved GitHub-native CLI/UI when authorized; do not invent successful writes. Check CLI authentication/project capabilities without exposing tokens. Do not expand scopes without approval.
4. Inspect canonical source projects read-only: global AGENTS and shared-workflow, kit AGENTS/design/README and current CLI help, delivery-brief routing and adoption, representative owned repo AGENTS and binding. Record versions/SHAs. Treat examples as patterns, never copy another repository's IDs, tokens, project number, deployment environment, customer name, old paths or hooks.

### Step 2 — Present an idempotent creation plan

Before creating anything, show:
- target resolved path, GitHub owner/repo slug, intended remote, visibility, initial branch, proposed separate Project name and visibility; what already exists and what will be created vs retained;
- exact scope of repo/project/issues/fields/files, installation choices, proposed CI and main-branch protection, changes to local files only vs remote changes, and rollback/partial-failure plan;
- whether GitHub supports native issue types and parent links for this owner and whether project fields/iterations can be verified;
- decisions requiring owner: visibility/license, board owner, toolchain if unresolved, runner selection, any privileged setup, cross-repo integration, and publication restrictions.

If approval is missing, return this plan and stop. If creation is authorized, perform the following steps incrementally, recording exact returned identities. Re-query after failures, do not retry a mutation blindly. Never delete an existing repository or project to fix a partial bootstrap.

### Step 3 — Establish standalone local and remote repository

- Use approved existing folder or create new folder only when authorized; nonempty folder and Git ownership must be understood. Preserve all preexisting files and local work. Do not clone into a nonempty unrelated directory.
- If neither remote nor local Git exists: choose one safe initialization direction (remote empty + local initial commit, or authorized remote seed + clone); avoid competing unrelated histories. Create GitHub repository in verified namespace with approved visibility; verify resulting ID/URL/default branch. If local repo exists, inspect before attaching/creating remote. Refuse mismatched origin until resolved. No forced push, history rewrite, or credential embedding.
- Keep repo standalone; do not add as a submodule of another product unless explicitly approved. Use portable relative workspace paths where possible. No obsolete or removable drive runtime or configuration dependencies; use verified fixed-volume user/installation locations and environment-derived roots. Avoid machine-specific paths in committed source.
- Configure authorized origin and main/default branch. Maintain a separate scoped work branch when baseline/policy permits; honor branch protection. Empty repo initialization may need a one-time initial branch publication; record specific approval, exact revision, then apply branch protection and verify.
- Set sensible privacy/safety: verify existing owner access, no unexpected collaborators or integrations, disable or avoid unnecessary deployment/internet hooks. Proposed main rules: PR required, configured passing checks and independent approval where supported; no force pushes/deletion; avoid rules that render sole-owner workflows impossible without an approved equivalent gate. Confirm actual settings, do not claim unsupported protections. No changing enterprise/org policies.
- License selection is explicit; private repository can remain unlicensed pending choice. Do not reuse externally owned code without provenance and license review.

### Step 4 — Establish the separate GitHub Project (Projects v2)

- Create exactly one new Project v2 under approved owner, with project-specific name, private by default. Verify project URL/number/ID and visibility as supported. Link repository to project where feature exists; verify any project auto-add workflow filters before enabling. Add scoped issues to actual project and confirm membership; a repository link alone is not membership.
- Establish fields/views in line with live shared policy and existing relevant conventions. Native issue Type (Epic / Feature / PBI / Task / Bug where available; actual configured type mapping, never assumed). Use native parent links: Epic root → Feature → PBI → Task; every PBI at least one Task. Bug under affected PBI with reciprocal link to bounded delivery Task. If account lacks native issue types or links, document capability, use approved mapping/fallback with clear limitations; do not claim native hierarchy was created if only textual links exist.
- Status default: existing configured fields when reused; for new project propose Todo, In Progress, Done (additional blocked/review states only if owner approves, track reason on issue). Native issue open/closed distinct from board status. PBI status derived from children and acceptance; do not mark Done solely on implementation completion.
- Sprint field iteration using configured cadence and timezone (e.g., Monday 00:00 to next Monday 00:00 if the governing policy specifies it); verify actual iteration dates in tool and account timezone. PBI target sprint, executing Task actual work sprint, pending Task planned sprint; preserve historical completion. Create current/future iterations as needed with actual owner approval; no fake historic assignments.
- Use existing labels/area vocabulary where appropriate; new project defines finite area labels only after bounded scope review (e.g. collection, attribution, dashboard, storage, operations, security for observability; these are examples not universal defaults). Exactly one area where supported; qualifier only useful distinct filters. Avoid duplicating native issue type or status. Milestones only defined outcomes, due dates only if explicitly approved.
- Create a board view and repository-filtered backlog view (`repo:OWNER/REPO`); show native Type first where supported, Parent issue, Repository, Labels, Sprint and Milestone, plus necessary status. Preserve configured fields/order when editing an existing view. Native Type can be missing from GraphQL field listings; do not overwrite a view from an incomplete field list. Use supported REST/UI controls and directly verify actual saved view and board cards; report limitations. Additional views only if useful (current sprint, defects/blocked, release readiness).
- No creating Epic/Feature/PBI/Task backlog until user brief and scope authorize it. Where authorized, translate original outcomes into concise Markdown issue bodies, native types/links, acceptance evidence and dependencies; use permanent GitHub issue numbers. Maintain parentage, links and board membership. Use relevant initial bootstrap Task under valid hierarchy, not an orphan. No invented work-item IDs, issue state, completion, or dates. For new tracker with unavailable features, retain local pending reconciliation per policy and report blocker instead of fabricating.

### Step 5 — Establish repository DNA and minimal files

Use canonical instructions as pointers, not duplicated personal policies. Preserve current policy synchronization mechanism, policy version, receipt and source integrity. Where current managed shared-workflow adoption tooling is available, inspect plan and apply only the authorized repo-scope changes; do not invent a tool or copy another repo's binding verbatim. Read source and verify actual workflow before using it. If the existing policy sources provide a binding schema, use that exact schema and verify it with the current source tooling.

Proposed minimal files (adapt only when justified by actual project type and source):
- `README.md` — purpose, status, prerequisites, how to open workspace, run/test/build once verified, documentation map, approved issue/project links. Clearly label planned vs implemented. No fictitious commands or badges.
- `AGENTS.md` — canonical project-specific objectives and architecture boundaries, safety and data rules, actual build/test entry points, repo-specific acceptance, owner/tracker/publication constraints, link to shared workflow or managed block. Keep concise; global personal instructions stay global. Use project-dna-agents-md if installed. Never have AGENTS.md import CLAUDE.md.
- `CLAUDE.md` — minimal `@AGENTS.md` import, no duplicate policies. Copilot instructions use a short reference to AGENTS.md. Codex and Antigravity use canonical supported instructions and generated role/skill mechanisms; verify actual harness discovery. Avoid reference loops and duplicative Antigravity context.
- `.workflow/binding.json` — generated/validated from current shared-workflow adoption: schema version, policy version and real source URL/hash, ownership mode, repository URL, tracker, native hierarchy mapping, separate Project URL/ID as supported, publication authority/reason, adoption work item reference when available. Do not use another project's ID, hash or adoption issue. Verify exact binding and sync receipt.
- `.gitignore` — actual toolchain build/cache outputs, `.local/` as applicable (especially worktree paths), local secrets/config, telemetry/private evidence/logs/database, user settings; tailor to actual scope. Verify `.local/worktrees/<name>/` ignored from primary checkout (local Git exclude is allowed by policy if needed). Never ignore tracked source or hide changes. Prevent accidental inclusion of arbitrary host data.
- `.gitattributes` — deliberate line endings/encoding only where justified; do not rewrite unrelated files.
- `<project>.code-workspace` — project root relative path "." and minimal verified settings; avoid machine-specific paths, external/removable drives and unrelated projects. Optional reference roots only if approved, clear read-only ownership constraints; no auto-start tasks, unsafe auto-approvals or secrets.
- `docs/README.md` and `docs/architecture.md` (or existing canonical design location) — source precedence, durable decisions and open choices. Use one architecture authority; proposed vs implemented distinction. A living data dictionary/threat model/operator guide only when relevant and authorized. No recurring speculative status/recap Markdown; current delivery on board.
- `.github/workflows/` — verified build/test/security checks selected by stack and supported environments; least privileges (read-only by default), pinned/version-reviewed dependencies and actions, explicit runner boundaries, timeouts, synthetic data, no live adapters or production keys. No fictional successful CI or empty "pass" check. Enable actual required checks after successful run and verify rule. Avoid unnecessary workflows before architecture.
- Optional `LICENSE`, `SECURITY.md`, contribution docs, issue templates, dependency manifest, lockfile, release process: only when justified and agreed. Avoid framework boilerplate implementation before design approval.

Use a source-of-truth rule: actual code/tests define executable behavior; living design defines required boundaries and direction; issues and project define current delivery scope/acceptance; Git history proves revision. Keep cross-project alignment explicit without creating a dependency on the engineering repositories. No auto-sync or cross-repo commit without separate scope.

### Step 6 — Adopt multi-harness delivery without altering the user's workstation

The Kit generates native roles/skills and maintains ownership. The delivery workflow assigns original issues and validates handoffs; neither should become a runtime dependency of the product. Use already active global roles/skills wherever sufficient. Do not install duplicate copies or overwrite foreign files; inspect any generated configuration diff, especially Antigravity's context limit. No global installation, uninstall, profile changes, shell PATH changes, model pin changes or permission grants without separate approval.

- Find Kit CLI. If absent on PATH, resolve the actual Node entry point in the authorized kit checkout. Check Node version and CLI help. Example for Windows PowerShell after substituting verified paths:

  ```powershell
  $KitRoot = '<verified agent-harness-kit checkout>'
  $Source = '<verified custom source checkout>'
  $Root = '<verified target primary checkout>'
  $Cli = Join-Path $KitRoot 'bin\agent-harness-kit.js'
  node $Cli --version
  node $Cli --help
  node $Cli doctor --source $Source --repo-roots $Root
  ```

  This example is a read-only diagnostic. Verify options against installed version and source. If a project installation is needed, run `plan` with explicit source/scope/project/harness selection and reviewed config; `apply` only after authority and plan validation. Follow Kit ownership checks, backups and isolated test home; never use --force or --replace-copies by default. Project adoption must not write user homes. Test generator in scratch, not real profile. The delivery-brief skill is bundled in agent-harness-kit's delivery pack; verify whether it is already installed before planning project-scope adoption. Avoid inheriting stale skills by assumption; compare actual installed discovery.
- Verify roles runner/researcher/implementer/reviewer/architect available or report gap across the requested harnesses. No hard-coded model IDs in repo except approved config owned by Kit; explicit user model/effort wins. Use best-value role and independent review. Self-contained briefs; delegated workers don't inherit conversational context automatically.
- Verify four harness entry points (Codex, Claude Code, GitHub Copilot, Google Antigravity) resolve canonical project instructions from fresh session, respect repo-level scope and no reference loops. Report actual checked vs deferred harnesses, context/customization budget, generated file ownership, and any constraints.
- Use the adaptive delivery-brief policy by default: B+ (Outcome Brief + Guardrail) for new projects and scoping, A+ (Bundled Issues) for active multi-item backlogs, and automatic Safe Split (A) for singletons or split boundaries. Verify common owner, authority, dependency readiness, rollback/release boundary and one-session fit. Preserve original issue acceptance and integrated evidence. Split/hold as required; explicit alternate method only. Keep installation intent distinct from project implementation.
- Before substantial work, verify tracked scoped Task with correct board membership and hierarchy. Assign unique isolated worktrees to orchestrator and each repo-working delegate in primary checkout's ignored `.local/worktrees/<name>/`; confirm branch, base SHA, scope, no junctions. Use detached review worktree only at exact SHA. No shared stash, no forced cleanup, no deletion of unique or uncertain work. Main orchestrator alone stages, numbers, commits, pushes and merges. Follow live shared-workflow cleanup safeguards at session start, handback/post-merge and close; report retained worktrees.
- Commit and publication: follow live policy. If the governing policy specifies dated and numbered subjects, use its exact configured format, timezone, initials and repository-wide numbering algorithm, and serialize assignment across worktrees. References in commit and PR bodies. Do not copy sequence manually or reserve a number on preview. Authorized checkpoints commit/push safe scoped work; integrate only when owner/binding/branch rules permit, independent review and exact checks passed. Separate release, deployment and stakeholder approval. Verify exact published revision, target state, and actual issue/board status. Preserve history; no force-push.
- For code, independent reviewer gets intended behavior, constraints and diff/candidate, not author's private reasoning. Verify risk-specific tests and full applicable CI using actual entry points. Record evidence, exclusions and failures; repair Task linked to Bug; rerun affected checks after changes. Mark Done only after own criteria plus applicable review/publication gates.

### Step 7 — Baseline and acceptance of the bootstrap

Review the full targeted diff and do not publish secrets, local config, raw logs, private source, or unintended files. If initial repo/board creation allowed but implementation not authorized, stop after the minimal baseline. A bootstrap is successful only when verified:

- Local primary path resolved and Git root correct, existing files preserved, working tree/branch and authorized origin known; no obsolete/removable drive dependencies.
- A separate distinct GitHub repository exists under correct owner, expected visibility and default branch; exact URL/ID; authorized remote verified. If initialization/push approved, exact baseline SHA and remote status confirmed.
- A separate distinct GitHub Project v2 exists under correct owner, expected visibility; URL/number/ID and actual repo association/membership verified. Views/fields/status/iterations/types/parents checked as applicable, limitations identified.
- Canonical AGENTS and CLAUDE/Copilot references resolve; current policy adoption and exact binding verified; branch protections/CI verified or explicitly pending, not misrepresented.
- Git excludes verified, no unexpected worktrees or unauthorized installations, no obsolete/removable drive dependencies, no secrets in staged diff. Kit doctor/read-only checks and actual source/discovery version reported; no claim all harnesses tested if not.
- Task tracked through authorized hierarchy/board; issue acceptance and publication evidence recorded; only mark complete if applicable gates pass. Report any partial creation, unavailable feature, untested build/CI, missing authorization, and next owner/action.
- No unrelated files, repository or project modified. If partial creation fails, keep verified IDs and retry only after reconciling state; never auto-delete GitHub repo/project or untracked local files. Rollback of newly created empty resources requires separate owner approval and exact ownership verification. Do not erase remote history or live work.

### Step 8 — Return concise operator handoff

Provide a verification table:
1. Local path, primary branch and status, remote URL, repository ID/visibility/default branch, exact baseline SHA and published status.
2. Separate GitHub Project URL/ID/visibility, linkage, actual fields/views, work-item numbers/types/parent links and sprint when approved.
3. Canonical global, kit, workflow and repo-specific source revisions; policy version and binding; generated vs existing files; harness discovery and doctor results.
4. Actual checks/test commands, result, evidence and coverage gaps; branch protection and CI status.
5. Remaining worktrees/owners, any scope blockers, privacy/permissions decisions, and next action.
6. Confirm no implementation/deployment unless separately authorized. Next step: use supplied project-specific inception brief and obtain architecture review/owner approval; translate into scoped original issues and A+/A packets.

If a project has already been prepared by another agent, the outcome is **verification and reconciliation**, not repeating the creation process. If a capability is missing, explicitly report what exists, what cannot be verified and which step needs user action. Do not fabricate IDs or successes.

## End of reusable prompt

### Maintainer notes (not part of copied prompt)

Keep this template generic: supply project-specific inception briefs, private repository URLs, board IDs, and local paths in your prompt when invoking it. Always follow the live installed global instructions and skill versions over any static summary.
