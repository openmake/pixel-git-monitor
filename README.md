# Pixel Git Monitor

[![Release](https://img.shields.io/github/v/release/openmake/pixel-git-monitor)](https://github.com/openmake/pixel-git-monitor/releases/latest) [![License](https://img.shields.io/github/license/openmake/pixel-git-monitor)](LICENSE)

**English** | [한국어](README.ko.md)

![Pixel Git Monitor demo screen](docs/screenshot.png)

A monitor that shows, as a **pixel-art factory**, where each pull request of a GitHub repository is on its way from **development → CI checks → staging install → verification → production shipment**.

- Every station has a worker. When there is work, the worker walks to the PR box and works on it (hammer, magnifier, wrench, stamp, carrying); with nothing to do they doze off (zzz); when something fails they raise a `!` and run around.
- PR boxes move along the belt as their stage changes, and once production is done they are loaded onto the truck and shipped.
- **Observation drones** carry the commit actually installed in each environment, sealed in a signed envelope, to the control room.
- The **security guard** stops forged envelopes whose signature does not match.

The screen is available in **English and Korean**. It follows the browser language, and the button at the top right switches between them (the choice is remembered).

## Quick start

Requires **Node 24 or later** — the server uses the built-in `node:sqlite` module, which became stable in Node 24. `package.json` declares this in `engines`, and the npm scripts check it before starting (see `scripts/check-node.mjs`).

```bash
npm install
npm run demo      # http://127.0.0.1:4820
```

The demo simulates a running line on an in-memory DB: PRs are opened, CI runs, and merged PRs are deployed to staging. Each observation agent in the config (`agents[]`) sends **signed observations over real HTTP**, and a forged envelope arrives every 35 seconds.
Verification is automatic: a PR passes as soon as its merge commit is observed on staging, and the demo ships each staging commit to production after 20 seconds.

## Monitor your own repository

```bash
npm install
npm run build && npm start      # http://127.0.0.1:4820
```

Open the page and enter a GitHub repository address in the **저장소 연결** (Connect repository) panel, e.g. `https://github.com/owner/repo`. The monitor checks that the repository exists, starts collecting right away, and keeps the list across restarts.

- Accepted formats: `https://github.com/owner/repo` (with or without `.git` or extra path), `github.com/owner/repo`, `git@github.com:owner/repo.git`, `owner/repo`.
- Up to 10 repositories. Removing one hides its PRs but keeps the recorded history.
- Public repositories work without a token (60 API requests/hour, so collection slows to every 30 minutes). Private repositories need a token with read access (see below).
- Who can change the list: if approvers are configured (`approval.approvers`), a logged-in approver (with CSRF token); otherwise only requests made on the monitor machine itself (`localhost`). Requests must also come from an allowed Host (`approval.allowedHosts`, or `PIXEL_ALLOWED_HOSTS`) and the same Origin. This keeps an exposed monitor from being changed by anyone.
- You do not need to turn on manual approval (`approval.enabled`) for this — adding approver accounts is enough. A login form then appears under the repository field, so you can connect/disconnect from a LAN or external address while verification stays automatic.
- If you run the monitor behind a reverse proxy on the same machine, requests carrying proxy headers (`X-Forwarded-*`, `Forwarded`, `Via`, `X-Real-IP`) are not treated as local. A proxy that adds none of them still looks local, so configure approvers in that case.
- The connected list is stored in the database; `repos` in the config file is only the initial list for the first run.

## Always-on example (macOS)

All names and paths below are examples. Adapt them to your own setup.

- Access: <http://127.0.0.1:4820> — the server listens on localhost only by default. To open it on a LAN or external address, set `HOST=0.0.0.0` and add that Host to `approval.allowedHosts`.
- Keep production settings and secrets outside the repository in `~/.config/pixel-git-monitor/` (mode 600).
  - `monitor.config.json`: production settings. Point to it with the `PIXEL_CONFIG` environment variable. The repository's `config/monitor.config.json` is for the demo.
  - `monitor.env`: observation agent HMAC secrets (`PIXEL_AGENT_SECRET_<ENV>`), GitHub webhook secret `PIXEL_WEBHOOK_SECRET`, `PIXEL_CONFIG`
  - `github-token`: GitHub PAT. When empty, collection runs every 30 minutes to stay within the public API limit of 60 requests/hour; when filled, it runs every `collection.resyncMinutes`.
- pm2: `pm2 start ecosystem.config.cjs` (reads `monitor.env` and `github-token` above and passes them as environment variables). `pm2 start` alone does **not** survive a reboot — also register it for boot and save the process list:
  ```bash
  pm2 start ecosystem.config.cjs
  pm2 startup        # run the command it prints to register auto-start at boot
  pm2 save           # save the process list so it is restored after a reboot
  pm2 list           # check that pixel-git-monitor is online
  ```
- launchd (instead of pm2): save the example below as `~/Library/LaunchAgents/cc.openmake.pixel-git-monitor.plist` — replace `/Users/<your-username>/openmake/pixel_git` with your own checkout path (launchd does not expand `~`, so use an absolute path). It runs `scripts/monitor-run.sh`, which reads `monitor.env` and `github-token` above.
  ```xml
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0">
  <dict>
    <key>Label</key>
    <string>cc.openmake.pixel-git-monitor</string>
    <key>ProgramArguments</key>
    <array>
      <string>/Users/<your-username>/openmake/pixel_git/scripts/monitor-run.sh</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/Users/<your-username>/Library/Logs/pixel-git-monitor.log</string>
    <key>StandardErrorPath</key>
    <string>/Users/<your-username>/Library/Logs/pixel-git-monitor.err</string>
  </dict>
  </plist>
  ```
  Then register it with launchd and verify it is actually loaded:
  ```bash
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/cc.openmake.pixel-git-monitor.plist
  launchctl list | grep pixel-git-monitor   # shows the service when loaded; empty means not loaded
  launchctl kickstart -k gui/$(id -u)/cc.openmake.pixel-git-monitor   # restart
  ```
  A plist file existing does **not** mean the service is running: if `launchctl list` shows nothing, the plist was never loaded — register it with `launchctl bootstrap` above and confirm with `launchctl list` (or `launchctl print gui/$(id -u)/cc.openmake.pixel-git-monitor`). If bootstrap reports "already bootstrapped", run `launchctl bootout gui/$(id -u)/cc.openmake.pixel-git-monitor` first, then bootstrap again. Logs go to `~/Library/Logs/pixel-git-monitor.log` / `.err` (the paths in the example plist).
- For the PAT, use a fine-grained token limited to the target repository with Read access to `Contents`, `Pull requests`, `Checks`, `Deployments` and `Metadata`. For a public repository, "Public repositories (read-only)" is enough.
- The observation agent is a single file, `dist/agent/observer.mjs` (Node 24+), built with `npm run build:agent`. Install it on each server and keep it running with launchd.
  - e.g. staging `~/deploy/staging/example-app`, production `~/deploy/production/example-app`
  - Install location: `~/.local/share/pixel-git-monitor-agent/` (executable and settings), secret in `~/.config/pixel-git-monitor/agent.env` (600)
  - Example launchd label: `com.example.pixel-agent`, log `~/Library/Logs/pixel-agent.log`
- If the deploy folder is on an external volume (`/Volumes/...`), macOS TCC may block launchd from reading it directly with `Operation not permitted`. One workaround is to wrap the agent once in `ssh -F /dev/null localhost` so it runs with sshd's permissions.

```bash
# staging server example (after installation, launchd runs this instead)
export PIXEL_AGENT_SECRET_STAGING=...        # same value as in the monitor's monitor.env
node dist/agent/observer.mjs ~/.config/pixel-git-monitor/agents/agent.staging.json
```

## Architecture

```
GitHub REST (resync)          ─┐
GitHub webhook (signed)       ─┼─→ SQLite (append-only events) ─→ verdict engine (pure functions) ─→ GET /api/* ─→ pixel factory UI
Observation agents (signed)   ─┤
Manual approval (optional)    ─┘
```

| Stage | Evidence | Pass condition |
|---|---|---|
| Development | PR | Development finished, i.e. the PR is merged (an open PR is "in development" and does not block the overall verdict) |
| CI checks | check runs | All required checks in `github.checks` succeeded |
| Merge to main | PR | Merged into the default branch (an open PR that passed CI is "To merge") |
| Staging | observation agent (or GitHub deployment records if the observation is stale or no agent is configured) | The installed commit contains the PR's merge commit |
| Verification | signed staging observation (or, if enabled, approval record) | **Automatic** (default): the staging install containing the PR is confirmed. **Manual** (`approval.enabled`): an approver OK'd a staging commit that contains the PR |
| Production | observation agent (or GitHub deployment records if the observation is stale or no agent is configured) | The installed commit contains the PR's merge commit |

- When no check is running and one is only waiting to be picked up, CI shows **Waiting for runner** (waiting). A cancelled check shows **CI cancelled** (unknown): it can also mean no runner was available or the time limit was hit, so it does not count as a failure. A re-run replaces it.
- A required check that has no record 24 hours after the merge is treated as one that did not exist yet, as long as another required check was recorded. The recorded ones must still pass.
- A PR merged with failing CI counts as **done** once its merge commit is installed in production. Its CI cell keeps showing **Merged red**.
- "Contains" is decided from the order of the default branch's collected commit history. Each collection takes the latest 100 commits, and the collected snapshots are combined, so the history reaches back up to the 90-day retention instead of a single 100-commit window. A merge commit found in no collected snapshot cannot be verified, so the stage becomes unknown instead of passing.
- If an observation is older than `freshness.observationMinutes`, that stage falls back to the GitHub deployment record when one exists (shown with source `github`); only when there is no deployment record does it become **unknown** (observation lost).
- GitHub deployment records are different: they are events, not heartbeats, and are used when no observation agent is configured for that environment, or when the latest observation is older than the freshness limit (stale). A successful deployment stays as the installed evidence until a newer deployment replaces it.
- Verification needs nobody by default. If staging observation is lost, verification becomes **unknown** too; a PR that went to production without passing staging shows verification as not applicable.
- With manual approval enabled, a PR that reached production without approval shows verification as **failed** (deployed to production without approval).

## Signature verification

**Observation agent → `POST /ingest/agent`**

| Header | Value |
|---|---|
| `x-px-key-id` | `agents[].keyId` |
| `x-px-timestamp` | Unix seconds |
| `x-px-signature-256` | `sha256=` + HMAC-SHA256(secret, `${timestamp}.${body}`) |

The server rejects a submission if any of the following applies, and records the reason at the signature checkpoint. Secrets and bodies are never recorded.
- Unregistered key
- Timestamp outside `maxClockSkewSeconds`
- Signature mismatch (constant-time comparison)
- Malformed body or unknown fields
- Reporting an environment other than the one assigned to the key (a staging key cannot report production)
- Repository not being monitored
- `seq` not greater than the previous value (replay)

**GitHub webhook → `POST /ingest/github`**
- `X-Hub-Signature-256` is verified with the secret named by `github.webhookSecretEnv`.
- Accepts `pull_request`, `check_run`, `deployment_status` (success only) and `push` (a push to the default branch brings the next resync forward).

## Observation agent

On each environment's machine, the agent only reads the installed commit of the deploy directory and reports it. The monitor never connects to those machines.

```bash
cp config/agent.example.json /etc/pixel-agent.json   # edit env, keyId, gitDir (or revisionFile)
export PIXEL_AGENT_SECRET=$(openssl rand -hex 32)    # same value as the monitor's agents[].secretEnv
npm run agent -- /etc/pixel-agent.json
```

Registered with launchd on each server (e.g. `com.example.pixel-agent`), the agent reports every 60 seconds and comes back automatically after a reboot once the user logs in. Check its state:

```bash
ssh <host> 'launchctl print gui/$(id -u)/com.example.pixel-agent | grep -E "state|pid"'
```

### Adding a repository to the environment panel

Connecting a repository on screen shows its PRs and CI right away, but not in the **Environments** panel. That panel shows the commit actually installed on each machine, so an agent on that machine has to report it. You do not need another agent: add the repository to the `targets` of the one already running.

1. On the machine that has the folder, add a line to `targets` in the agent's config file. `gitDir` is the repository folder on that machine.

   ```json
   {
     "monitorUrl": "http://monitor.example.com:4820",
     "env": "local",
     "keyId": "local-agent",
     "secretEnv": "PIXEL_AGENT_SECRET_LOCAL",
     "intervalSeconds": 60,
     "targets": [
       { "repo": "example-org/example-app", "gitDir": "~/deploy/local/example-app" },
       { "repo": "example-org/example-tool", "gitDir": "~/work/example-tool" }
     ]
   }
   ```

2. Restart the agent and check that the log says `ok 202`.

   ```bash
   launchctl kickstart -k gui/$(id -u)/com.example.pixel-agent
   tail -3 ~/Library/Logs/pixel-agent.log   # [agent local] example-org/example-tool ok 202 1a2b3c4
   ```

Good to know:
- Connect the repository on screen first. Reports for a repository that is not connected are rejected and counted as rejected signatures.
- The agent reports the folder's current commit (`HEAD`). Uncommitted changes and work in other worktrees do not appear.
- To also see work that is not on GitHub yet, add `"workDir": "~/work/example-app"` (your development checkout) to that target. The agent checks its worktrees too, and branches with unpushed commits or uncommitted changes appear as `Local` rows in the PR flow. Only branch names, commit SHAs and times, and counts are sent, never code or file names. Update the monitor before the agent.
- The `dev` environment is shown only once it has reported.
- If a repository has no staging or production, skip those stages in the monitor config. Otherwise they stay `Not observed` and `Unknown`.

  ```json
  "repoSettings": {
    "example-org/example-tool": { "skipStages": ["staging", "verify", "production"] }
  }
  ```

## Verification

By default the verification stage runs **automatically**: there is no approval desk and nothing to press. A PR passes verification once a signed observation confirms that the staging install contains its merge commit, and then waits for production.

### Optional: manual approval

Set `approval.enabled` to `true` only if you want a person to sign off on staging before production.

1. Add an approver:
   ```bash
   npm run approver -- alice
   ```
   The password must be at least 12 characters. Put the printed JSON into `approval.approvers`.
2. After actually trying the build on staging, the approver presses OK or Reject (reason required) at the **approval desk** on screen.
3. The server records the decision only if the requested SHA equals **the staging install SHA currently confirmed by a signed observation**. Approvals pressed on a stale screen are rejected.

Security:
- Passwords are hashed with scrypt. More than 5 failed logins within 10 minutes locks the account.
- Session cookies are HttpOnly and SameSite=Strict (Secure when served over HTTPS). Sessions are stored in the database, so logins survive a server restart. Changing an approver's password ends their existing sessions.
- Approval requests check the CSRF token, Origin and Host (`approval.allowedHosts`, default `127.0.0.1:<port>` and `localhost:<port>`). Logout is checked the same way.
- Ingest endpoints and logins are rate-limited per IP (`/ingest`: 60 requests/minute; logins: 30 attempts per 10 minutes per IP, plus 5 failed attempts per name per 10 minutes).
- Secret files (GitHub token file, `monitor.env`) must be readable only by their owner (mode 0600); the server fixes the mode at startup.

## Environment variables

```bash
export PIXEL_GITHUB_TOKEN=ghp_xxxx                    # optional — token value or a file path; without it, public API at 60 requests/hour
export PIXEL_WEBHOOK_SECRET=...                        # when using the webhook
export PIXEL_AGENT_SECRET_STAGING=...                  # agents[].secretEnv
export PIXEL_AGENT_SECRET_PRODUCTION=...
export PIXEL_CONFIG=~/.config/pixel-git-monitor/monitor.config.json   # optional — settings outside the repository
export PIXEL_ALLOWED_HOSTS=192.0.2.10:4820             # optional — extra Hosts allowed to change state
npm run build && npm start
```

## Screen design

- **"Look here" strip**: gathers only failures, pending approvals (manual mode only), unknowns, lost observations, signature rejections in the last 10 minutes and delayed GitHub collection (over twice the interval) at the top. Clicking an item jumps to that PR or panel.
- **Pixel factory canvas**: drawn at a native 512×288 resolution and scaled only by integer factors of device pixels, so dots stay the same size. All sprites (characters, machines, props) are drawn in code with no external assets (`src/web/pixel/`). The look is inspired by the 3/4 top-down office style of pixel-agents.
- **Mobile**: when the screen is narrower than 573px, the canvas stays at 1× and scrolls sideways, automatically scrolling to a station with a problem. Tapping a box pins its PR details. The PR table turns into cards (title + 6 stage chips) and touch targets are at least 44px.
- **Ordering**: counters and the PR table show what needs attention first (failed → unknown → awaiting verification → in progress → done). Completed PRs are collapsed.
- **Filters**: click a status count to list only those PRs, including merged ones. You can also search by number, title or author, sort by longest idle, and pick a repository when several are connected.
- **Fold the factory**: folding leaves a six-step summary. Narrow screens start folded, and the choice is remembered in the browser.
- **Accessibility**: text colors meet WCAG AA (4.5:1) on the dark background. Canvas content is also provided as a screen-reader summary (`aria-live`). Respects `prefers-reduced-motion`.
- **Language**: English and Korean. Server messages (verdicts, rejection reasons, errors) are translated on screen, and a test checks that every on-screen string has an English version (`src/shared/i18n.ts`).
- **Font**: [Galmuri](https://github.com/quiple/galmuri) (SIL Open Font License 1.1, `src/web/public/fonts/Galmuri-OFL.txt`).

## Configuration (`config/monitor.config.json`)

| Key | Description |
|---|---|
| `repos` | Initial repositories for the first run (`owner/repo`). May be empty — connect repositories from the screen |
| `environments` | Environments with dev, staging and production roles (exactly one per role) |
| `github.tokenEnv` / `webhookSecretEnv` | Names of the token / webhook secret environment variables |
| `github.checks` | Names of required CI checks |
| `agents[]` | Observation keys: `keyId`, the `env` it may report, secret environment variable `secretEnv` |
| `repoSettings` | (Optional) Per-repository settings keyed by `owner/repo`. `checks`: required CI checks for that repository (default `github.checks`); `skipStages`: stages it does not have (`staging`, `verify`, `production`). Skipping `staging` also makes `verify` not applicable |
| `approval` | Manual approval: `enabled` (default `false` = automatic verification), the `env` to approve, `approvers[]`, `allowedHosts` |
| `access.requireLogin` | When `true`, only logged-in approvers can see the page data and read API (`/api/*`) (default `false`). Needs an account in `approval.approvers`; manual approval can stay off. `/ingest` (signature-checked) and `/api/health` stay open |
| `freshness` | Observation freshness (minutes), signature timestamp tolerance (seconds) |
| `collection` | Resync interval (minutes), PRs per repository |
| `ui.refreshSeconds` | Screen refresh interval (seconds) |

## Tests

```bash
npm test          # 183 tests: verdict engine · automatic verification · signature verification · webhook · observation agent · manual approval · repository connection · translations
npm run typecheck
```

## Known limitations (MVP)

- Manual approval targets a single staging install SHA of the first repository. Approving several repositories separately needs a target-selection UI.
- Failed-login records live only in memory, so a restart resets the per-name lockout counters (sessions themselves are stored in the database and survive restarts).
- Signature checkpoint statistics count only since the server started.

## License

Copyright 2026 openmake. [Apache License 2.0](LICENSE); see also [NOTICE](NOTICE). The bundled Galmuri fonts are under the SIL Open Font License 1.1 (`src/web/public/fonts/Galmuri-OFL.txt`).
