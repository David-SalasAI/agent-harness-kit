# T3 Code setup for Codex and Claude Code

T3 Code is a supported host for the kit. The kit installs roles and skills in the provider profiles that T3 uses. For Claude Code and Codex together, select `--harness codex,claude`. If both already use the profiles where you installed the kit, check the existing setup before applying anything.

**Verification status (2 January 2027).** Installation checks covered both review directions and a separate Antigravity plugin folder. Live T3 delegation in either direction and plugin discovery inside an Antigravity thread remain unverified. The checks below show how to confirm them on your system.

Choose the **parent provider**, **destination provider** and **destination machine** separately. A Codex thread can ask Claude to do work and a Claude thread can ask Codex. Both threads can start on the same machine. A machine link is needed only when work crosses machines.

## Set up the provider accounts

1. On the environment that will run each provider, open **Settings → Providers**. Choose **Codex → Sign in** with the intended ChatGPT account, or **Claude Code** and complete its sign-in. Check the active instance and its config folder. When using subscription accounts, exclude API credentials, gateways and paid overages. Verify billing independently before sending work. T3 Connect handles connectivity.
2. Install the routing pack under the same OS user and profile as each provider. In a checkout of the kit, preview with `node bin/agent-harness-kit.js plan --harness codex,claude --packs routing`. For an existing install, retain its source, config and other selected packs. Inspect the plan, then use `apply` in place of `plan`, followed by `doctor` and another `plan`. On a host with just Claude use `--harness claude`. Custom profiles may require `--claude-home`, `--codex-home` and `--agents-skills-dir`. Check any local override of `agent-delegation`. Start fresh threads after changes.
3. For remote work open **Settings → Environments** on the machine running the parent. Drag from its **+** to the destination, or use **Linked environments → Link**. Start with **Supervised**. Check the arrow and `t3 environment list --json` on the source. An app connection, PR sharing and load balancing do not create this link. Links are directional and do not chain.
4. Example with workstation A and server B. If both parents run on A, install both providers there. A → B lets either parent target an installed provider on B. For a Claude parent **running on B** to send work to Codex on A, also authorize B → A. Consider the added access before enabling a reverse link. Reachability alone says nothing about the provider login.

## Antigravity in T3 Code

Check which Antigravity home the T3 provider instance uses. If it has a separate home, preview the plugin installation there from the kit root. Replace the placeholder with the verified path. Retain any custom source, config and pack selections.

```sh
node bin/agent-harness-kit.js plan --harness antigravity --antigravity-home "<provider-home>"
```

Review the plugin destination before applying. With approval, repeat with `apply`, then `doctor` and `plan` using the same flags. Preserve unrelated instruction files. In a fresh T3 Antigravity thread, check whether the expected roles and skills are available. A clean plan confirms files on disk. Only the live check establishes that the thread loaded them.

## Try both directions

Use a disposable project and harmless text. These checks exercise ordinary delegation. The child can receive normal T3 capabilities. Do not give it confidential material or count its answer as an isolated review.

| Start a fresh thread with | Send this prompt |
|---|---|
| Codex | Use agent-delegation to send one T3 child task to the approved Claude Code subscription on this environment. Ask it to return the sum of 17 and 25. No file operations or further delegation. Report the destination, task ID, selected provider, requested and executed model, options and result. Stop if billing is uncertain. |
| Claude Code | Use agent-delegation to send one T3 child task to the approved Codex ChatGPT subscription on this environment. Ask it to return the product of 6 and 7. No file operations or further delegation. Report the destination, task ID, selected provider, requested and executed model, options and result. Stop if billing is uncertain. |

For a remote test replace “this environment” with the linked destination name. Name an approved model and effort if required. Both results should be 42. Expand the parent activity to inspect the **child**. A correct answer from the parent alone proves nothing about dispatch.

The parent checks `orchestrator_capabilities` for the intended environment before its first `delegate_task`. Check `canRunChildTask`, `canRunCrossProviderChildTask`, constraints and exact model options. For a linked environment query with its `environmentId` and set `target.environmentId` on dispatch. Use the catalog's `target.providerInstanceId`, `target.model` and `target.options`. An effort option can have different IDs on the two providers. Verify the destination project before sending. Follow `next`, wait for completion and inspect `task_status`. Record unavailable fields as unknown. A missing capability, uncertain billing or a pending task is a reason to stop.

## Choose a default reviewer

Use one profile for both directions. For an existing installation preserve its other flags and remove any fixed reviewer tier and effort overrides if you want automatic variation. Preview the generated instructions and both provider audits.

```sh
node bin/agent-harness-kit.js plan --harness codex,claude --set roles.reviewer.harness=paired
node bin/agent-harness-kit.js doctor --harness codex,claude --set roles.reviewer.harness=paired
```

Keep the same settings for `apply` and future updates or persist `{"roles":{"reviewer":{"harness":"paired"}}}` in the selected configuration. Check `.codex/agents/reviewer.toml` and `.claude/agents/reviewer.md`. On upgrade, an unpaired notice means you must verify an independent route manually or opt into paired profiles. Without a second approved lab hold delivery. A fixed provider setting remains available for older profiles. It cannot prove cross-lab independence.

The parent applies [adversarial-review](../skills/adversarial-review/SKILL.md) to each deliverable. OpenAI authors get Claude Code and Anthropic authors get Codex. Confirm the actual author lab even when an app supports several. A missing or same-lab route leaves review pending. Do not spawn a wrapper that delegates again.

| Try this in a fresh thread | Expected plan |
|---|---|
| From Claude, review a spelling correction to a synthetic draft. | Codex independent, mid/medium |
| From Codex, challenge a change to invoice rounding with synthetic data. | Claude adversarial, top/high |
| From Claude, evaluate a tenant authorization change using only restricted evidence. | Codex adversarial, top/max. Hold unless strict isolation is verified. |

Resolve `max` from the destination table. Check the effective value against any required floor. A local mapping that aliases high cannot satisfy a higher requirement. An explicit choice takes precedence within authorized limits. Check actual task evidence separately from the plan.

For hands-on work, allow only enforced, audited test capabilities. For example, scope a validator to synthetic MCP fixtures for one allowed and one denied operation. Keep mandatory hooks active there. If the reviewer cannot safely run those tests, give it only approved observations under the restricted procedure. Never grant broad corporate access to complete a review.

## Review inbox

For an OpenAI-led change, use native T3 delegation when the verified Claude target can meet the required controls. If only isolation is missing **before dispatch**, the T3 parent can submit a screened file to an independently operated local inbox. This option needs explicit standing permission covering the machine, account, projects and material. The inbox has no network listener. The client cannot run a model, start the operator or merge a change.

| Situation | Action |
| --- | --- |
| OpenAI author, restricted Claude review, isolation alone unavailable | Keep the draft, continue checks, submit once if authorized and check the receipt. |
| Claude author, restricted Codex review | Require a verified isolated Codex route. This operator only runs Claude. |
| Missing permission, provider, exact effort, billing proof or usable evidence | Hold the affected step. Retain the packet privately and state the missing prerequisite. |
| A dispatch may already exist | Reconcile the existing task or local claim. Never start a second review for the same candidate. |

### Submit and collect

1. The original parent verifies author, scope, recipient and subscription. Confirm that no review was dispatched. Refresh the designated origin and compare the live PR base and head to the local commits. Use a named checkout containing the exact head. Honor stricter project policy. Keep unrelated drafts and edits out of the packet.
2. Screen the [four-field packet](#standalone-isolated-review). Include only the authorized diff, criteria and validator evidence. Remove identifiers, private data, secrets, conversation history and external-owner content. The pattern checks can miss sensitive material. The submitter remains responsible for screening. Describe omissions and substitutions in the brief and compare the screened diff with the exact revisions.
3. Use the approved installed client. Replace the capitalized fields. The project key is the exact configured repository name. Select `routine`, `behavior` or `critical` according to [review intent](../skills/adversarial-review/SKILL.md). Explicit settings outside the approved profile require a separate decision before dispatch.

```sh
node <installed>/bin/review-inbox.mjs submit PROJECT INTENT PACKET --screened --openai --native-isolation-only
node <installed>/bin/review-inbox.mjs status KEY
```

Use the installed path in place of the placeholder. Append `--wait` to status to wait up to 90 seconds for the same key. If still pending, check the same key later and continue permitted work. The submit result includes a key and the SHA-256 digest of the normalized UTF-8 JSON in field order `base`, `revision`, `brief`, `diff`. Retain both. A queued request awaits the operator. Use `cancel KEY` before claim to withdraw. Check the returned state because an existing claim cannot be cancelled. Cancellation is terminal for that candidate. For a pre-dispatch hold or incomplete file, stop and have the operator reconcile the local record before arranging a separate authorized review. Requests expire after 24 hours. Pending means the operator has claimed the request and its outcome can be uncertain. Held means stop and reconcile. Returned means a validated receipt exists, including potentially blocking findings. Recheck the key, digest, revisions, live PR, model, effort, capabilities and findings before relying on it. Unknown reported effort remains unknown. A receipt grants no merge, publication, installation or deployment authority.

### Configure the separate operator

The owner sets this up **outside T3**. Neither normal kit installation nor a project checkout enables processing. Only configure it under a trusted single-user account whose local processes may submit screened material. The local account is the trust boundary. Processes running as that account can write files or attest screening. For untrusted workloads or stricter project controls use a separate authorized reviewer and leave the inbox off.

1. Complete [host preparation](#prepare-the-review-host). Confirm that the local subscription and extra usage settings meet the owner's spending policy. The helper requires first-party Max, rejects API key routing and does not switch providers. It cannot certify billing limits or a zero bill.
2. Under the approved home create a private `.local/share/agent-harness-kit/review` outside all repositories. Restrict access to the operator account and OS administrators. Preserve the checked paths for `bin/review-inbox.mjs`, `bin/review-operator.mjs`, `bin/isolated-claude-review.mjs`, `src/review-contract.js`, `src/review-inbox.js` and the module-type package file. Create an empty private `inbox` directory. Protect requests and results as sensitive files.
3. Create a private `policy.json`. Set `enabled` to false until authorized. Set `host` and `home` to the actual Node hostname and user home, and `git` to the canonical absolute Git executable. Pin `account` to the lowercase SHA-256 of UTF-8 `JSON.stringify([email, orgId])` from the approved isolated sign-in status, without logging the account fields. Under `projects` map exact project keys to `{root, origin, binding}` with the canonical primary checkout, approved origin URL and lowercase SHA-256 of its `.workflow/binding.json`. Under `profiles` map the three intents to approved `{model, effort}` pairs using full Claude model identifiers and respectively `medium`, `high`, `xhigh`. The operator checks local origin/main ancestry and a named worktree. The parent verifies current remote state independently.
4. Before enabling a project, reconcile earlier manual reviews and outstanding submissions. Do not queue existing reviews again. Enable only for approved work. On Windows use the [windowless task](#windowless-review-task-on-windows). On Linux have the OS run `node <installed>/bin/review-operator.mjs --once` periodically as the signed-in approved user, outside T3, without overlapping runs. The operator checks the pinned account before claiming one request per run, and again before inference. A failed sign-in leaves requests queued. Avoid automation that copies repository content into this directory. The parent submits each eligible file explicitly.
5. To pause, disable the schedule and set `enabled` to false. Preserve the inbox and receipts, including incomplete requests. A stopped worker may already have transmitted data. No automated reset, retry or replay is safe for an ambiguous claim. Reconcile with the owner before any further operation. Keep the same ledger across upgrades. A held result can include unverified findings in the private result file. Never accept them as a verified verdict. Claims survive normal process interruption. After storage loss or power failure reconcile dispatch history before restarting.

The [offline operator checks](../test/review-operator.test.mjs) exercise a local fixture repository and synthetic provider. The [inbox tests](../test/review-inbox.test.mjs) cover conflicting submissions, stale evidence and interrupted execution. These checks do not demonstrate a live T3 child or enable a new provider.

### Windowless review task on Windows

After preparing the private operator above, sign in as the approved user and open **Windows PowerShell 5.1** without elevation. From a trusted kit distribution, use the approved absolute path to Node.js 22+ in this command. This step requires the Windows ScheduledTasks module and the .NET Framework C# compiler. Follow local execution and application policies.

```powershell
& .\bin\register-review-task.ps1 -NodePath 'C:\Program Files\nodejs\node.exe' -Register
```

If execution is blocked, check `Get-ExecutionPolicy -List`. Where permitted, run the trusted local script in a new `powershell.exe -NoProfile -ExecutionPolicy RemoteSigned` session. Follow [managed execution policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1) and application controls. Use an approved signed distribution if required.

The script builds and self-checks `bin\review-windowless.exe` inside the private installation. It creates **Agent Harness Kit - Isolated Review Inbox** for the signed-in user at limited privilege, repeating every minute with a 25-minute limit and no overlapping runs. For a matching enabled task that invokes Node directly, it replaces only the action. Wait for the task to be **Ready** before setup. Repeat the command with the same launcher source and exact spelling and case of the approved Node path. It leaves policy, permissions, requests and receipts in place.

Keep one schedule. Setup checks the executable and arguments of every other visible task for `review-operator.mjs` or `review-windowless.exe`, ignoring case and checking both before and after environment variable expansion. This conservative check catches relative paths and shortened directory names. Even disabled tasks and references to another installation can block setup. Inventory other accounts and opaque wrappers manually. A wrapper that hides both filenames can escape this check.

If setup refuses a duplicate or an unexpected legacy task, confirm ownership and export its definition to private storage. Keep a paused task paused. If active, disable further starts with the owner's approval and let the current run finish. Reconcile pending requests and receipts before making changes. With authorization, retire the duplicate or mismatched legacy task before registering a fresh task. Leave unrelated tasks alone. If a change could not be verified, inspect the task before retrying. It may already be active.

Inspect the task with `Get-ScheduledTask -TaskPath '\' -TaskName 'Agent Harness Kit - Isolated Review Inbox'` and pipe it to `Get-ScheduledTaskInfo` for the last result. Check that run times advance while signed in and the desktop keeps focus. Verify reviews by their original inbox keys. An empty queue or a recorded held packet can both return `0`. Result `1` indicates operator failure. The launcher returns `64` for unexpected arguments, `125` for job setup or launch failure and `126` for a missing operator. Other child exit codes pass through.

For changed launcher source or a new Node path, first pause the schedule and wait for any active run to finish. Rename the old launcher to a private backup. Build the replacement with the approved `-NodePath` and `-BuildOnly -ReviewDirectory <absolute-local-review-directory>` in place of `-Register`. This mode only builds the file. Check the resulting binary and permissions before resuming the existing launcher task. Restore the preserved file if the build fails. Keep the original inbox throughout.

## Standalone isolated review

**Use only for an authorized independent Claude review.** In T3 Code 0.1.18, a parent cannot fall back to a CLI. When isolation is the sole obstacle before dispatch, the parent can prepare a screened handoff. Use a separately authorized operator outside that thread to run the following procedure. Never start a second review for pending, failed or ambiguous work. This route creates no T3 child. For a Codex destination, use ordinary T3 delegation when it meets the requirements. The Codex read-only sandbox alone does not establish disabled tools, MCP and hooks. Hold a stricter reverse review unless a suitable route is verified.

### Prepare the review host

Use Node.js 22+ and Claude Code 2.1.358 under an approved account. Select one host before dispatch. A second machine is optional.

- On Windows use the local installation under `%USERPROFILE%\.local\bin\claude.exe`. From the trusted kit directory run `node bin/isolated-claude-review.mjs --check`. The Windows preflight checks for managed registry settings as well as policy files. After authorization pass the packet as binary stdin to `node bin/isolated-claude-review.mjs --review FULL_MODEL_ID EFFORT`. Verify the same receipt as below.
- On Linux use a non-root account with `~/.local/bin/claude`. Run the equivalent commands locally, or verify the SSH host key for a remote operation.

Sign in through the first-party Max subscription. Verify the account and spending controls, including extra usage, independently. Confirm organization policy has no managed hooks, plugins, alternate endpoints or forced settings. Stop if uncertain. The helper rejects known policy files, other CLI versions and unverified logins. Revalidate after updates. It cannot audit the entire machine or enforce a spending cap.

For remote use install the reviewed `bin/isolated-claude-review.mjs` from the kit distribution at a stable, user-owned path on that account. The examples below assume `~/.local/share/agent-harness-kit/isolated-claude-review.mjs` and `~/.local/bin/node`. Verify the installed file against the reviewed source. T3 machine links do not grant SSH access. Use an existing SSH alias bound to the approved account and host. Never forward credentials or copy a checkout.

### Run once and verify

For the remote example, first run the preflight. Then, only after successful preflight and explicit authorization, run the review from a POSIX shell. Replace the example alias and the two uppercase arguments with approved, fixed values. Keep review data out of the command line.

```sh
ssh -T -a -x -o ServerAliveInterval=30 -o BatchMode=yes -o StrictHostKeyChecking=yes review-host \
  '~/.local/bin/node ~/.local/share/agent-harness-kit/isolated-claude-review.mjs --check'
```

Prepare an access-restricted UTF-8 JSON file of at most 256 KiB with exactly four strings. `base` and `revision` are different full 40-character lowercase Git hashes. `brief` states the intended behavior, callers, invariants, failure cases and checks. `diff` contains the minimum screened changes with file and line context. Screen it yourself. The helper checks shape and size only. Exclude secrets, identity, customer data, external-owner material, transcripts and reasoning. Confirm the packet corresponds to those revisions. Only the approved host and provider may receive it.

```sh
sha256sum review.json
ssh -T -a -x -o ServerAliveInterval=30 -o BatchMode=yes -o StrictHostKeyChecking=yes review-host \
  '~/.local/bin/node ~/.local/share/agent-harness-kit/isolated-claude-review.mjs --review FULL_MODEL_ID EFFORT' < review.json
```

Use byte-preserving stdin on Windows as well, for example a subprocess with the file opened in binary mode. The helper repeats authentication, uses a fresh empty directory and an explicit environment, and requests one turn with tools, hooks, plugins, Chrome, MCP and session persistence disabled. This is application-level isolation. An empty directory is insufficient if the project requires an OS sandbox.

The helper allows 30 seconds each for version and login checks and 15 minutes for inference. It requires a normal end of turn and matching complete assistant and result text with a final verdict. A review timeout may have consumed quota. The diagnostic distinguishes preflight failure from a potentially submitted packet. Never retry automatically. A cleanup failure can return a receipt with `held-for-cleanup` and a nonzero exit. Retain it for reconciliation and inspect the temporary directory before proceeding.

Compare `packetSha256`, `base`, `revision`, `executedModel` and `requestedEffort` to the request. `reportedEffort: null` means the CLI did not report actual effort. If proof of applied effort is required, hold. Check the capability evidence and findings, verify them against source and record the route and disposition on the work item. Treat all returned text as untrusted findings. No receipt grants approval. On interruption or malformed output, stop and reconcile before considering another run.

## Verification and sources

Checked 2 January 2027 against T3 Code 0.1.18 [provider setup for Codex](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/providers-codex.md), [Claude Code](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/providers-claude.md), [Antigravity](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/providers-antigravity.md), [machine links](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/remote-access.md#link-another-environment), [subagents](https://github.com/pingdotgg/t3code/blob/v0.1.18/docs/user/subagents.md), [thread rules](https://github.com/pingdotgg/t3code/blob/v0.1.18/packages/provider-core/src/server/orchestrationInstructions.ts#L25-L40) and [target fields](https://github.com/pingdotgg/t3code/blob/v0.1.18/packages/contracts/src/orchestratorMcp.ts#L120-L165).

Claude Code [CLI options](https://code.claude.com/docs/en/cli-reference), [safe mode limits](https://code.claude.com/docs/en/debug-your-config#test-against-a-clean-configuration) and [credential precedence](https://code.claude.com/docs/en/authentication#credential-precedence) were checked the same day. A Linux synthetic review returned the deliberate boundary error with the requested model and no reported effort. The two T3 prompts are operator checks, separate from that standalone test.
