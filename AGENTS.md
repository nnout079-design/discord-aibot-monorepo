# Agent Notes: Mental Health Feature

# Agent Notes: Vehicle-Noise Audio Events Feature

## What changed

- Added a dedicated Python inference service at `services/audio-events/`.
  - Runs a FastAPI app with `/health`, `/classify`, `/vehicle`, and `/metrics` endpoints.
  - Default model: `MIT/ast-finetuned-audioset-10-10-0.4593` (Audio Spectrogram Transformer, 527 AudioSet labels, multi-label).
  - Vehicle labels are configured as case-insensitive substrings in `config/vehicle-labels.json`.
  - Accepts `audio_base64` (WAV/FLAC/OGG), decodes via `soundfile`, resamples to 16 kHz, returns `is_vehicle` + `top_label` + detections.
  - Exposes Prometheus metrics for requests, vehicle detections, and inference latency.

- Vehicle-noise callbacks in `soundproof`:
  - `src/streaming/audio-events-client.ts` — HTTP client for `/vehicle` (disabled when `AUDIO_EVENTS_URL` is unset).
  - `src/streaming/vehicle-callback.ts` — routes detections through the existing `updateGameState → evaluateGameRules` pipeline to post a Discord channel message, and POSTs a JSON event to `VEHICLE_NOISE_WEBHOOK_URL` when configured.
  - `POST /stream/audio` on the companion server — capture clients upload base64 audio clips (same `x-stream-token` auth as `/stream/frame`).
  - `voice-transcriber.ts` — runs vehicle-noise detection alongside Whisper transcription on voice-channel audio.
  - New rules in `src/gaming/rules.ts`: `vehicle-siren`, `vehicle-aircraft`, `vehicle-horn`, `vehicle-engine`, `vehicle-generic` match `vehicle-noise` events.

## Environment variables

```env
# soundproof
AUDIO_EVENTS_URL=http://localhost:8100          # http://audio-events:8100 in compose
VEHICLE_NOISE_WEBHOOK_URL=                      # optional outbound callback
VEHICLE_NOISE_THRESHOLD=0.4

# services/audio-events
MODEL_ID=MIT/ast-finetuned-audioset-10-10-0.4593
VEHICLE_THRESHOLD=0.4
MAX_CLIP_SECONDS=30
VEHICLE_LABELS_PATH=config/vehicle-labels.json
```

In production, `soundproof/fly.toml` points `AUDIO_EVENTS_URL` at
`https://discord-audio-events-service.fly.dev`; the service deploys as the
`discord-audio-events-service` Fly app (`services/audio-events/fly.toml`).

## Pushing a game audio clip

```bash
curl -X POST http://localhost:3000/stream/audio \
  -H "content-type: application/json" \
  -H "x-stream-token: $STREAM_INGEST_TOKEN" \
  -d '{"guildId":"...","channelId":"...","game":"star citizen","audioBase64":"'"$(base64 -w0 clip.wav)"'"}'
```

# Agent Notes: Mental Health Feature

## What changed

- Added a dedicated Python inference service at `services/mental-health/`.
  - Runs a FastAPI app with `/health`, `/analyze`, `/crisis`, `/emotion`, `/embed`, and `/metrics` endpoints.
  - Loads a configurable model catalog from `config/models.yaml`.
  - Ships with two default models:
    - `Akashpaul123/modernbert-crisis-detection` — binary crisis/safe classification.
    - `cirimus/modernbert-large-go-emotions` — 28-label multi-label emotion classification.
  - Optional embedding models:
    - `answerdotai/ModernBERT-large` — general embeddings.
    - `AIMH/mental-bert-large-uncased` — mental-health-domain embeddings.
  - Applies a safety/triage policy in `src/safety.py` and returns suggested resources from `config/resources.json`.
  - Exposes Prometheus metrics for requests, crisis detections, and inference latency.

- Added `/wellness` slash commands to every Discord bot:
  - `/wellness check <message>` — analyze crisis risk, emotions, and triage level.
  - `/wellness resources` — list crisis support resources.
  - `discord-aibot` also screens `/ask` prompts before calling Claude and short-circuits with a safety response if crisis risk is high.

- Each bot has a local HTTP client at `src/reasoning/engines/mental-health-client.ts` that talks to the service.

## Environment variables

All bots need `MENTAL_HEALTH_URL` pointing at the service, e.g.:

```env
MENTAL_HEALTH_URL=http://localhost:8000
```

In Docker Compose the service is reachable at `http://mental-health:8000`.

## Running locally

1. Start the Python service:

```bash
cd services/mental-health
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn src.main:app --host 0.0.0.0 --port 8000 --reload
```

2. In another terminal, run any bot:

```bash
cd discord-aibot
cp .env.example .env
# fill in DISCORD_TOKEN, CLAUDE_API_KEY, MENTAL_HEALTH_URL
npm install
npm run build
npm start
```

## Docker Compose

The `mental-health` service is defined in `docker-compose.yml` with a 2 vCPU / 4 GB RAM limit.
ModernBERT-large is memory-hungry; if you disable the large emotion model and only use the crisis model (ModernBERT-base), you can lower this to 2 GB.

```bash
docker compose up --build mental-health discord-aibot
```

## Adding or swapping a model

Edit `services/mental-health/config/models.yaml`:

```yaml
my_classifier:
  task: text-classification
  model_id: your-hf-username/your-model
  threshold: 0.5
  enabled: true
```

Restart the service. The bot client code does not need to change.

## Fine-tuning a custom model

Place a CSV with `text` and `label` columns in `services/mental-health/data/`.

```bash
cd services/mental-health
python -m training.finetune \
  --model_id answerdotai/ModernBERT-large \
  --dataset_csv data/your-data.csv \
  --output_dir ./outputs/my-classifier \
  --num_epochs 3
```

Then export to ONNX if desired:

```bash
python -m training.export_onnx \
  --model_path ./outputs/my-classifier/model \
  --output_path ./outputs/my-classifier/model.onnx
```

## Safety reminders

- This bot is **not** a substitute for professional mental health care.
- The crisis classifier is a supportive triage tool, not a diagnosis.
- Do not use real user messages to train models without explicit consent and a privacy review.
- Store hashed/anonymized user IDs and keep a clear retention policy.
- Always provide human escalation paths (mod roles, crisis resources, emergency services).

## Build verification

```bash
# TypeScript bots
cd discord-aibot && npm run build
cd ../soundproof && npm run build
cd ../lkeff-listen && npm run build
cd ../airhornbot && npm run build
cd ../lastfm-client && npm run build

# Python service
cd ../services/mental-health
python -m compileall src training
```

## Deploying to Fly.io

A `fly.toml` is provided for every service/bot:

- `services/mental-health/fly.toml`
- `discord-aibot/fly.toml`
- `soundproof/fly.toml`
- `lkeff-listen/fly.toml`
- `airhornbot/fly.toml`
- `lastfm-client/fly.toml`

### One-time setup

1. Install `flyctl` and authenticate:

```bash
fly auth login
```

2. Create each Fly app (or run `fly launch --no-deploy` once per app):

```bash
fly apps create discord-mental-health-service
fly apps create discord-aibot
fly apps create discord-soundproof-bot
fly apps create discord-lkeff-listen-bot
fly apps create discord-airhornbot
fly apps create discord-lastfm-client
```

3. Set secrets per app. At minimum each bot needs `DISCORD_TOKEN` and, where applicable, `CLAUDE_API_KEY` or `LASTFM_API_KEY`:

```bash
fly secrets set DISCORD_TOKEN=xxx -a discord-aibot
fly secrets set CLAUDE_API_KEY=xxx -a discord-aibot
```

For the mental-health service you can optionally set `HF_TOKEN` if you use gated models.

### Deploy manually

```bash
# Deploy a single app
fly deploy --config services/mental-health/fly.toml services/mental-health

# Deploy all apps
./deploy-fly.sh
```

### Deploy via GitHub Actions

Add a repository secret named `FLY_API_TOKEN` (create with `fly tokens create deploy -x 999999h`).
Pushes to `main` or `master` will automatically deploy all apps via `.github/workflows/deploy-fly.yml`.

### Internal service URL

Discord bots reference the mental-health service via HTTPS in production:

```env
MENTAL_HEALTH_URL=https://discord-mental-health-service.fly.dev
```

Each `fly.toml` sets this default. Update it if you choose a different app name.

# Agent Notes: Moderation Bot (modbot)

## What changed

- Added a `modbot/` package: message-scanning moderation bot for the
  Socialize / Visible Vapor server.
  - `src/scanner.ts` — leetspeak/diacritic normalization + offence tiers:
    CRITICAL (minor/sexual refs) -> delete + 1h timeout; HIGH (slurs,
    "gay" as insult) -> delete + warn, 2nd -> 10m timeout; MEDIUM
    (profanity + bypasses like "fonk", middle-finger emoji) -> delete +
    warn, 3rd -> 10m timeout; LOW (begging, mod disrespect) -> flag only.
  - `src/index.ts` — `messageCreate` handler. Members with
    ManageMessages/Admin are exempt. Warn counts are in-memory (reset
    on restart).
  - `.quote` analysis: invocations of `.q`/`.quote`/`!quote` are tracked
    per channel; output posted by `SOCIALIZE_BOT_ID` is re-scanned since
    AutoMod cannot filter bot messages. Flagged quote output is deleted
    and the recent invoker is held responsible.
  - `src/setup-automod.ts` — one-time `npm run setup:automod` creates
    the 8 AutoMod rules (keyword, regex, presets, mention-spam, spam).
    Idempotent: skips rules that already exist by name.
- `docker-compose.yml` — `modbot` service on discord-network, no DB deps.
- `.env.example` — MODBOT_DISCORD_TOKEN, MODBOT_GUILD_ID,
  MODBOT_LOG_CHANNEL_ID, SOCIALIZE_BOT_ID.

## Environment variables

```env
DISCORD_TOKEN=<modbot token>        # MODBOT_DISCORD_TOKEN in compose
GUILD_ID=<Visible Vapor guild id>   # only needed for setup:automod
LOG_CHANNEL_ID=<mod-log channel>
SOCIALIZE_BOT_ID=<Socialize Fun bot user id>
```

## Required Discord setup

- Enable the **Message Content** privileged intent in the dev portal.
- Bot role needs Manage Messages, Moderate Members, Send Messages
  (+ Manage Server for `setup:automod`).

## Running

```bash
cd modbot
cp .env.example .env   # fill in values
npm install && npm run build
npm run setup:automod  # one-time AutoMod rules
npm start
```

# Agent Notes: Matrix Consolidated Deployment + LLM Awareness

## What changed

- `deploy/matrix/` — single-machine Fly deployment ("matrix"):
  - `Dockerfile` — multi-stage: builds all six TS bots, then a
    node:20-bookworm-slim + python3.11 image with one shared venv for
    both inference services (CPU torch wheels).
  - `run.mjs` — process supervisor. Spawns each bot and uvicorn service,
    restarts crashes with capped exponential backoff, forwards SIGTERM,
    exposes `GET http://127.0.0.1:8090/matrix-status`.
  - `fly.toml` — `discord-matrix` app on `cpu_kind='performance',
    cpus=8, memory_mb=16384`, `matrix_data` volume at /app/data.
    Public ingress -> soundproof companion server on :3000.
  - Budget: mental-health 4c/4G, audio-events 2c/2G, soundproof 1.5G,
    discord-aibot/lastfm 768M, lkeff-listen/airhornbot/modbot 384M.

- `soundproof/src/streaming/llm-awareness.ts` — LLM machine-set registry.
  - Polls MENTAL_HEALTH_URL + AUDIO_EVENTS_URL `/health` every 30s.
  - `/health` now reports `llm.sets` (configured/healthy/latency).
  - `GET /stream/llm-status` (x-stream-token) returns the full registry
    incl. per-set cpu/mem profile and the MATRIX_CPU_CORES/MEM_MB totals.
  - State transitions (up<->down) log to console and post to
    `LLM_ALERT_CHANNEL_ID` when set.
  - `/stream/audio` fast-fails 503 while the audio-events set is down.

- Dependencies: discord.js ^14.13 -> 14.28.1 everywhere, pg 8.23.1,
  express 5.3.0. Majors left alone (anthropic sdk 1.x, ioredis 6,
  openai 7, dotenv 18, @types/node 26, typescript 7) — bump deliberately.

## Deploying the matrix

```bash
fly apps create discord-matrix
fly volumes create matrix_data --region iad --size 10 -a discord-matrix
fly secrets set DISCORD_TOKEN=... OPENAI_API_KEY=... CLAUDE_API_KEY=... \
  LASTFM_API_KEY=... LASTFM_API_SECRET=... STREAM_INGEST_TOKEN=... \
  LOG_CHANNEL_ID=... SOCIALIZE_BOT_ID=... -a discord-matrix
fly deploy --config deploy/matrix/fly.toml .
```

Databases (postgres/redis/mongo) and prometheus/grafana stay as
separate services — point DATABASE_URL/REDIS_URL/MONGO_URL at them via
secrets if bots need them.

# Agent Notes: Docker Hardening (16 GB host budget)

Applied to `docker-compose.yml`:

- Global `x-app-logging` anchor: json-file, 10 MB x 3 files per container.
- `HF_HUB_DISABLE_SYMLINKS=1` on mental-health + audio-events; HF caches
  live on named volumes (`mental_health_cache`, `audio_events_cache`).
- `tmpfs` /tmp (100M) on the python inference services.
- Healthchecks on every service; mental-health/audio-events also fail
  above ~90% of their memory limit (cgroup read) so autoheal restarts
  them before the kernel OOM-killer.
- `autoheal` service (willfarrell/autoheal) restarts any container marked
  unhealthy — Docker alone does not restart on healthcheck failure.
- mental-health adapters load with `low_cpu_mem_usage=True` (needs
  `accelerate`, added to requirements.txt).

## Host-level: sysctl (not settable per-container)

`vm.*` sysctls are host-kernel parameters — the compose `sysctls:` key
only accepts namespaced params (net.* etc). On a dedicated Linux host
for the 16 GB box, add to /etc/sysctl.d/99-discord.conf:

```conf
vm.swappiness=10          # prefer page-cache reclaim over swap
vm.dirty_ratio=15         # cap dirty page cache (% of RAM)
vm.dirty_background_ratio=5
vm.overcommit_memory=1    # python/node allocators overcommit heavily
```

then `sysctl --system`. On Docker Desktop for Windows these apply to
the WSL VM (`wsl -d docker-desktop`); on Fly.io the host is managed —
the equivalent controls are the machine size and swap volumes
(`fly machine update --swap-size` is not supported; keep RAM budgeted).

# Agent Notes: First-Aid Tooling (diagnostics + REA forensics)

## What changed

- `scripts/first-aid.ps1` — one-shot stack triage. Report mode (default)
  audits .env Discord tokens against the live API (detects stale gens and
  doubled-token lines), lists docker health, flags container/.env token
  drift, verifies LAN-published ports (0.0.0.0), and runs `fly checks list`
  per deployed app. `-Fix` syncs the valid token into stale .env files and
  recreates crash-looping containers.

## Recovery circuits used here (runbook)

- TokenInvalid on bots: env is baked at container create — `docker compose
  -f docker-compose.yml up -d --force-recreate <svc>` (never `restart`).
- Two compose files: `compose.yaml` (defaulted) vs `docker-compose.yml`
  (the live stack) — always pass `-f docker-compose.yml`.
- LAN access for Mac: ports must publish `0.0.0.0` (not `127.0.0.1`) and a
  Windows firewall inbound rule is required (admin):
  `netsh advfirewall firewall add rule name="Discord bots LAN" dir=in
  action=allow protocol=TCP localport=3000-3005,5433,6379,8000,8080,8100,8200,9090,11434,27017`
- Docker Desktop can silently fail to publish ports (HostConfig set,
  NetworkSettings.Ports empty). `docker run -p` works when compose
  publishes stall; socat forwarder sidecars on `discord-aibot-monorepo_database-network`
  bridge it (pgfwd:5433, redisfwd:6379, mongofwd:27017). Proper fix:
  restart Docker Desktop, then `up -d`.
- Local Windows Postgres owns 0.0.0.0:5432 — container postgres maps to
  5433 to avoid the clash.
- IPv6-only binds (aiohttp `[::]`) fail Fly TCP checks — set `HOST=0.0.0.0`.
- Discord tokens: resetting in the dev portal kills ALL generations; the
  live session only survives until the process restarts. Treat `.env`
  DISCORD_TOKEN as source of truth; first-aid script verifies via
  /users/@me (200 vs 401).

## REA forensics (MCP server `rea`)

Use when a bot/service crashes with no useful logs (native crash, hung
process, suspect binary dep):

- `capture_process_scenario` — snapshot a running/crashing process.
- `gdb_console` / `gdb_session_status`, `close_gdb_session` — debug a
  crashing native binary (e.g. whisper/ffmpeg deps in soundproof).
- Frida tools (`frida_session_status`, `close_frida_session`) — live-hook a
  node process.
- `correlate_static_and_runtime` — tie a crash back to a known binary.
- `capture_electron_scenario` / `capture_web_scenario` — for any future
  desktop/dashboard UI.

# Agent Notes: Opt-in Event Moderation

- `modbot` registers guild-scoped `/event` commands in comma-separated `GUILD_IDS`
  (Compose: `MODBOT_GUILD_IDS`), falling back to `GUILD_ID` when empty. Each guild
  has independent event resources and analysis sessions. The bot invitation needs
  the `applications.commands` scope.
- `/event setup confirm:true` requires Manage Server and creates isolated event
  roles, a voice call, a silent waiting room, notices, and a private moderator
  channel. It never assigns roles or overwrites existing resources. If setup
  partially fails, review the created resources before retrying.
- `/event voice` supports mute/unmute, deafen/undeafen, move, and disconnect.
  Both actor and bot need the relevant channel permissions and role hierarchy.
  Discord audit logs identify the requesting moderator in the reason.
- `/event analysis action:start voice:... notice:... alerts:...` requires Manage
  Server, `VOICE_ANALYSIS_ENABLED=true`, `WHISPER_URL`, and `WHISPER_API_TOKEN`.
  In Compose, prefix these with `MODBOT_`. Local-rule moderation needs no OpenAI key.
  `VOICE_MODERATION_PROVIDER` defaults to `local`; select `openai` and configure
  `OPENAI_API_KEY` to additionally classify transcripts using `omni-moderation-latest`.
  Provider selection is frozen per session and disclosed in its consent notice.
  Changing provider requires a restart/new session and fresh participant consent.
- Each current human participant must use `/event consent allow:true` before
  capture. New arrivals pause capture; withdrawal, leaving, stopping, and the
  one-hour session expiry clear the relevant consent/capture state. Consent is
  in memory and does not survive restart. Use `/event analysis action:stop` to stop.
- Audio goes from bounded in-memory WAV buffers to the authenticated self-hosted
  `services/whisper-api` service. In `local` mode transcripts go only to local language
  rules (not a general toxicity/threat classifier). In `openai` mode only transcript
  text additionally goes to `https://api.openai.com/v1/moderations`; no Discord IDs
  or audio are added to that request. OpenAI retention policies apply. Neither mode
  invokes Soundproof's conversation graph. Already submitted processing cannot be
  recalled, but its result is discarded after withdrawal.
- OpenAI mode validates configuration before joining voice, bounds response size,
  rejects malformed responses, supports cancellation/timeouts, and never silently
  falls back to local rules on provider failure. Failed reviews produce generic
  private availability alerts (at most once per minute per session), not safe verdicts.
  No provider errors, transcripts, or credentials are included in those alerts/logs.
- To activate on Fly, securely set `OPENAI_API_KEY` and
  `VOICE_MODERATION_PROVIDER=openai` together on `discord-modbot`. Merely providing
  a key does not opt participants into external processing; mode defaults to local.
- Alerts contain member/channel IDs and categories, never transcripts. They are
  rate-limited to one per member per minute and require a private moderator-only
  channel. No AI-triggered punishments are performed. This does not analyze video,
  identify interruptions, or replace a human moderator.
- Runtime: Node >=22.12 for `@discordjs/voice` 0.19.2. Modbot and matrix Docker
  images use Node 22. Voice reception still needs a live Discord smoke test.
- Verification: `npm --prefix modbot test` builds and runs offline boundary tests;
  `npm --prefix modbot audit --omit=dev` checks production dependencies.
- Whisper API: private Fly app `discord-whisper-service`, port 8201, 2 shared CPUs /
  2 GB RAM, English-only `base.en`, CPU-only torch. It pins the same upstream commit
  as the clone at `services/whisper` (86098128c0b4f24f0e2aa2994de830614b474227).
  The upstream clone is a nested Git repository; the API build installs the pinned
  source directly so deployment does not depend on committing the clone.
- `WHISPER_API_TOKEN` must match on Whisper and modbot. Set
  `WHISPER_URL=http://discord-whisper-service.internal:8201` for Fly clients.
  `run.py` uses a dual-stack socket: Fly health checks connect over IPv4 while
  `.internal` clients use IPv6. There are no public service ports. The API bounds
  upload size/time, rejects concurrent inference, and keeps audio in memory.
- Deploy: `fly deploy --remote-only --config fly.toml --yes` from
  `services/whisper-api`, then from `modbot`. The Whisper image build runs
  `python -m unittest discover -s tests` and downloads the model before rollout.
  Local Python verification requires installing `services/whisper-api/requirements.txt`;
  API tests mock inference and do not require loading torch or the Whisper model.

# Agent Notes: Local Discord Companion Diagnostics

- `discord-companion` is a local Windows CLI workspace, not a Fly service or injected
  Discord plugin. Requires Node ^22.19, ^24.11, or >=26 for REA compatibility.
- Verify: `npm test --workspace discord-companion` (14 offline regression tests).
- Diagnose: `npm run diagnose --workspace discord-companion -- --client all`.
- REA binary inspection: `npm run inspect --workspace discord-companion -- --client stable --artifact binary`.
  Use `--artifact asar --source-path splashScreenPreload.js` for a focused static
  package analysis. Broad ASAR analysis is bounded to 15 seconds and hit that limit
  on this installation; exact-member requests get 30 seconds. Failures stay explicit.
  Reports retain artifact digests and Evidence IDs, not full Evidence, recovered
  source, raw startup logs, or profile data. Rerun REA directly for full source output.
- Exit-code explanation: `npm start --workspace discord-companion -- explain --exit-code=-2147483645`.
  Exit 1 from diagnose/inspect indicates findings or unavailable evidence, not a CLI crash.
- Scope is standard LOCALAPPDATA installations of stable, Canary, and PTB. Version
  directories are sorted numerically; reports disclose that newest-directory selection
  does not prove launcher/running-process version. Only SquirrelSetup.log and the
  selected installation's debug.log are read, bounded to their final 128 KiB. Profile,
  session, cookie, token, and message stores are not inspected.
- Read-only REA CLI bridge pins rea-agents 6.5.0, calls fixed static commands without
  a shell, bounds analysis time/output, and does not patch fuses or attach debuggers.
  Windows PTY process capture is unsupported by the currently connected REA provider.
- December 2026 verification: stable Discord 1.0.9270 is missing icudtl.dat and
  packages/RELEASES. Normal updater launch reproduced exit -1 / missing RELEASES;
  direct launch reproduced 0x80000003 with 'Invalid file descriptor to ICU data
  received'. Canary has a visible running window and its inspected installation
  has no missing-file findings. Do not copy Canary runtime files into stable or
  clear authentication data; repair stable with its official matching installer.
- RELEASE BLOCKER: adding rea-agents 6.5.0 introduces npm advisories (9 reported,
  including critical cross-spawn Windows command injection). REA 7.0.0 metadata
  still pins affected cross-spawn 7.0.6. No install-script approvals, audit-force
  downgrades, or security-policy overrides were applied. Resolve upstream dependency
  security before production deployment; local functional verification is not a
  clean security audit.
- Verified REA binary Evidence ID:
  `ev_1e11abdaedd96dc6bcb0bc3a8e8b48d95bb3a95082990b336715eeff7eacf8c2`.
  Verified focused ASAR Evidence ID (`splashScreenPreload.js` only):
  `ev_7ebac7d9ff276f85a7f7dc6e1a0499ce3f5afef95607dd9c6b6f88356bb84028`.
  IDs identify deterministic observations; the companion does not persist full
  CLI Evidence graphs across runs.
- Follow-up Stable 1.0.9271 repair: its ICU data and packages/RELEASES are present.
  The ENOENT mkdir error for APPDATA/discord/1.0.9271 came from a stale roaming
  junction pointing at E:/DeveloperData/Discord/Roaming/discord while only C: and
  F: were mounted. The existing matching profile directory was on F:. Preserved
  the original junction as discord.offline-E-link-20261208-042548 and recreated
  APPDATA/discord as a junction to F:/DeveloperData/Discord/Roaming/discord. No
  profile contents were read, moved, or deleted. Version-directory creation then
  succeeded; normal Update.exe --processStart Discord.exe exited 0, with one
  responding Stable window and no detected Error window. Check redirected path
  targets and mounted drive letters before recommending a profile reset.
- The responding-window check above was insufficient: Stable subsequently showed
  InconsistentInstallerState (trying to install the host version currently running).
  Native updater logs showed host 1.0.9271 absent from its fresh installer records.
  Neither legacy Update.exe nor the root Discord.exe launcher alone repaired this.
  Close only Stable processes, verify Discord Inc. Authenticode on the installed
  updater_bootstrap.exe, and use the official native bootstrap with the existing
  root and user-data paths: `updater_bootstrap.exe --no-gui --user-data-path
  <APPDATA>/discord <LOCALAPPDATA>/Discord stable`. No installer database deletion,
  profile reset, fuse patch, or manual database editing was needed.
- Windows GUI-subsystem programs can outlive a PowerShell `&` invocation, leaving
  LASTEXITCODE unset; that is not a confirmed native failure. Track the actual
  bootstrap process with Start-Process -PassThru / WaitForExit instead of launching
  duplicates. After bootstrap finished, start the root Discord.exe launcher.
- Post-bootstrap verification at 04:36 on December 8: fresh native updater logs
  reported 'Already up to date. Nothing to do.' and 'Update to latest complete.'
  Stable PID 35448 had a responding Chrome_WidgetWin_1 window, not a #32770 native
  error dialog. Renderer Document was not exposed through UI Automation, so these
  checks do not establish that the login/home page rendered; request visual user
  confirmation. Window title equality with 'Error' alone misses dialogs titled
  'discord' and must not be treated as proof of successful startup.
- The user subsequently confirmed that Stable displays its normal login/home
  screen after the native bootstrap repair. Full startup is now user-verified.
- REA dependency remediation follow-up: upgraded discord-companion to registry
  rea-agents 7.0.0 and raised its Node engines to match upstream. Audit dropped
  from nine findings to four (two critical, two moderate), NOT zero. A user-approved
  root override scoped to rea-agents@7.0.0 requests cross-spawn 7.1.2, but the
  published package bundles cross-spawn 7.0.6 and npm retains it. The new resolved-
  dependency regression correctly fails until a genuinely patched artifact is used.
  Remaining findings are cross-spawn/REA and Frida/minimatch. Do not suppress them.
- The user explicitly approved building a patched source artifact after the scoped
  override failed. Cloned services/rea-source at tag rea-agents-7.0.0, commit
  fc6867c5145d81031fe7637a56b75e4b720f20c9. Its local package.json now marks the
  build private and records upstream commit/patch provenance in discordCompanionBuild;
  pins cross-spawn 7.1.2; resolves all nested cross-spawn via $cross-spawn and
  Frida's minimatch via 11.0.10. All original overrides and allowScripts are retained.
  Frida uses the named Minimatch API; compatibility still needs verification.
- Source packageManager is npm 11.21.3; installed system npm is 11.20.0. Source
  dependency installation uses `npm exec --yes --package=npm@11.21.3 -- npm install
  --ignore-scripts`, leaving global tooling and script approval controls unchanged.
  Source prepare.mjs invokes Husky, so do not accidentally run it and mutate git
  config. Source prepack.mjs runs build:cached and generated-skill checks; preserve
  those checks. No build artifact is integrated yet and no deployment is approved
  while the audit remains nonzero. Build/package integration must be reproducible;
  never commit binaries, dist, node_modules, or the nested repository as a gitlink.
- The source build requires EXACT Node 24.22.1 (.nvmrc), not installed Node 26.13.1.
  discord-companion/build-rea.mjs downloads the official Windows x64 node.exe into
  ignored .cache and verifies SHA256 d702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5,
  obtained from https://nodejs.org/dist/v24.22.1/SHASUMS256.txt. Global Node/npm remain
  unchanged. Builder pins Git SHA, adds private provenance, preserves all original
  allowScripts entries, installs with --ignore-scripts, explicitly runs upstream
  prepack checks, and packs with automatic lifecycles skipped to avoid Husky git
  config mutation. Generated tarball and source checkout are gitignored; source
  lock snapshot is discord-companion/rea-source-lock.json. No artifact exists yet.
- Source npm 11.21.3 runtime audit is zero, but FULL source audit still fails on
  four build-only minimatch copies: @electron/asar (11.0.9), @google-automations/
  git-file-utils (11.0.9), @stryker-mutator/core (11.0.9), glob (11.0.5). Patched
  root minimatch 11.0.10 is installed. Overrides, npm update, fresh lock-only
  resolution plus npm ci, npm dedupe, non-forced npm audit fix, and a direct dev
  pin have NOT replaced these nested copies. Do not weaken the full audit gate.
- Builder supports --refresh-lock (backups stored in ignored .cache/lock-backups;
  resolution cutoff 2026-12-01) and --resume (validates installed lock through the
  upstream check-dependency-install script, then still dedupes, audits and runs
  prepack). Source npm ci took 13 minutes; resume avoids repeating that install.
- User explicitly approved testing isolated npm 12.2.3 (November 18, mature and
  supports Node 24.22.1). If it resolves the graph, pin it for this local build;
  do NOT change global tooling. Test installation is running under isolated Node
  24 with npm exec --package=npm@12.2.3, ignore-scripts, prefer-dedupe, cutoff Dec 1.
  That test COMPLETED with the same 1 high finding; do NOT pin npm 12 or change
  the source packageManager. npm 11.21.3 remains pinned. Direct Arborist loadActual
  confirms all four bad minimatch nodes have effective incoming spec 11.0.10 but
  valid=false; they are NOT bundled or symlinked. Root minimatch 11.0.10 is valid
  for both the direct dev pin and Frida. CLI install/reify has not repaired those
  invalid nested edges. The earlier statement that the npm 12 test is running is
  historical; no dependency installation is currently active.
  Companion STILL uses registry REA 7.0.0 with vulnerable bundled dependencies;
  critical findings remain there until a patched artifact is actually integrated.
  New tests assert real resolved cross-spawn/minimatch versions and fork provenance;
  do not relax them to make the unpatched registry package pass.
- Latest companion verification: TypeScript build passes; tests 15/17 pass. Failures
  are the new fork-provenance guard (registry package private field is undefined)
  and actual Frida minimatch 10.2.5 versus required 11.0.10. No tarball integrated.
  npm config checks: dry-run=false, package-lock-only=false, omit empty. These are
  NOT responsible for the unresolved invalid nested edges. Next investigation
  should use a minimal resolver control / ideal-tree comparison rather than
  repeating full source npm ci or weakening security tests.

## Latest REA build status: pnpm migration

- User approved isolated pnpm and dependency installation, NOT injection into
  running Discord. Keep client inspection read-only. Global tooling unchanged.
- pnpm 12.25.1 uses native launcher installation hooks; these were NOT enabled.
  The build now uses mature pnpm 11.29.0 (Nov 22) with the isolated Node 24.22.1.
- NEW source worktree: discord-companion/.cache/rea-pnpm-source, detached at
  fc6867c5145d81031fe7637a56b75e4b720f20c9. It shares Git objects with services/rea-source.
  The older npm checkout and stale rea-source-lock.json are historical, unused.
- build-rea.mjs now bootstraps pnpm in .cache/pnpm-toolchain (one dependency,
  scripts disabled), not inside the uninstalled source project. It translates
  existing override policies into native pnpm-workspace.yaml, preserves strict
  engines, enforces minimumReleaseAge 10080 with NO exceptions, and freezes installs.
- The COMPLETE source dependency audit is now ZERO with pnpm. Source lock resolved
  900 packages. No patched tarball has yet been integrated into the companion.
- verify-pnpm-install.mjs validates native v9 pnpm root/installed lock snapshots,
  settings/overrides, manifest specifiers, and ACTUAL direct package.json versions.
  It uses yaml 2.9.1 and pnpm's own @pnpm/dependency-path 1001.1.11 parser for aliases
  and peer suffixes, with NO child processes. Six pure regressions pass; actual
  pnpm-control installation verification and full audit also pass.
- Builder copies that verifier into source scripts/check-pnpm-dependency-install.mjs
  and adds a pnpm dispatch at the existing verifier entry, preserving npm logic
  and ALL existing comments. Source native verification passed during prepack.
- Subsequent blocker was missing Windows native job-control addon. Registry SLSA
  provenance identifies EXACT source commit fc6867c... for rea-agents@7.0.0 and
  binds the donor archive's SHA512. Builder now restores ONLY manifest.json and
  rea-windows-x64.node from the integrity-pinned published 7.0.0 archive, then
  runs upstream verify:windows-native:artifact. This follows native/windows/README.md.
  Do NOT disable native controls, use another release, or install compilers.
- Donor is kept in ignored .cache/upstream-native-7.0.0. SHA512 base64 is
  aIQx6EVG94lYF0B6CR9LZY0Su+rfhekljIgEdCrAvB/YwIeL9heJYgDDXvKn/2XIbuggNLAs512JmWmAodGMng==.
  Native SHA256 is a07cefc9e818b7fa356c1b0634d0c7ffdf24e3292e99e0131378f1bf03c49007.
- GNU tar treated an F: archive argument as a remote host. Fixed producer to run
  tar against a RELATIVE archive filename in its owned donor cache directory.
- CURRENT build command: npm run build:rea --workspace discord-companion -- --resume;
  active tool shell cbbcc1. Check its output before launching another build.
  On success it packs .cache/rea-agents-7.0.0.tgz and saves rea-pnpm-lock.yaml.
- Remaining: integrate tarball using root npm workspace install (main repo stays
  npm), verify actual resolved dependencies and all 23 tests, audit root, run live
  read-only diagnose and focused REA inspection. Do not claim deployment readiness
  while old registry dependency/security guards remain. No commit or deployment.

## Latest successful build checkpoint

- Native restoration and upstream artifact verification SUCCEEDED, including PE,
  ABI, NAPI and SHA256 checks. Then full upstream prepack SUCCEEDED. Root toolchain
  .bin had to be added to the CHILD PATH so Turbo could find isolated pnpm; no
  Turbo command/config or global PATH was changed.
- Patched archive NOW EXISTS at discord-companion/.cache/rea-agents-7.0.0.tgz.
  Frozen pnpm snapshot saved at discord-companion/rea-pnpm-lock.yaml. Full source
  audit remains ZERO. Build completed in tool shell 7ca33c, exit 0. Detailed log
  overflow C:\Users\ddosn\AppData\Local\Temp\devin.exe-overflows\shell-7ca33c-6db681f71b82529d\content.txt.
- ACTIVE integration command (check it BEFORE retrying): tool shell caed39,
  npm install --workspace discord-companion --save-exact --ignore-scripts
  ./discord-companion/.cache/rea-agents-7.0.0.tgz, run from root.
- After integration, verify package.json got a workspace-relative file: spec and
  actual loaded package provenance plus cross-spawn 7.1.2 / Frida minimatch 11.0.10.
  Run all 23 companion tests (includes six new native pnpm-verifier regressions),
  root npm audit and npm ls, then bounded read-only live diagnose/inspect. No deploy.
- Source native verifier no longer spawns pnpm: it uses pinned pnpm's PUBLIC
  @pnpm/dependency-path parser (1001.1.11) plus YAML parser and real package versions.
  Both pure regressions and actual pnpm control invocation passed. User confirmed
  dependency installation only; no running-client injection has occurred.
- Once verified, simplify obsolete npm build-attempt notes/snapshot references;
  preserve earlier artifacts as ignored backups rather than deleting user files.

# Agent Notes: Advisory Game Operations

- Soundproof registers `/ops report`, `/ops status`, and `/ops plan`. Runtime access
  requires an approved coworker plus Manage Server permission; DMs are rejected.
- Reports are isolated by guild/channel/named game-match, limited to 20 per session,
  expire after ten minutes, and are in-memory only. This is single-process state;
  do not scale across workers without introducing a shared, isolated state store.
- `/ops plan` requires an explicit provider and confirm-sharing flag. Submitted
  player reports, timestamps, and optional mechanics text are sent, not voice,
  streams, or Discord IDs. Optional `hearing:amplified-in-ear` changes advice only;
  it performs no DSP, hardware control, or detection-range enhancement. Mechanics
  text remains unverified data. Prompt constraints withhold numerical spacing and
  ranges when game scale, positions, visibility, or weapon ranges are missing.
  These are model instructions, not a deterministic tactical/range validator.
- OpenAI uses OPENAI_API_KEY; Claude uses CLAUDE_API_KEY or ANTHROPIC_API_KEY.
  Requests have 15-second timeouts, no retries, and bounded output. Errors are
  generic and never log provider payloads. No automatic provider fallback occurs.
- This is recommendation-only: no unit-control adapter, autonomous execution,
  durable queue, or automatic doctrine learning. No Fly deployment was performed.
- Verify with `npm test --workspace soundproof`; 61 tests passed after this addition,
  including seven operations isolation, expiry, permissions, and concurrency tests.

# Agent Notes: Offline Whisper Hearing Simulation

- `services/whisper` is a separate nested Git checkout. Its new standalone
  `hearing_simulation.py` and `test_hearing_simulation.py` are untracked there,
  not automatically tracked by the parent repository or installed by the API.
- Run `python -m unittest -v test_hearing_simulation` from that directory.
  Seven tests passed in the cached Python 3.11 Docker image with networking off.
- CLI: `python hearing_simulation.py --distance 20 --profile bilsom-howard`.
  Defaults to a synthetic tone, reports JSON, and writes audio only with --output.
  Optional --input accepts at most ten seconds of 16-bit PCM mono/stereo WAV.
- Distance models an isolated source relative to its reference distance, not
  already-mixed stream audio. Gain is an arbitrary 4x simulation parameter, not
  branded device performance; it amplifies noise too. Linked peak limiting is
  digital only, not calibrated SPL, hearing protection, or an extended-range claim.
- No Whisper model/transcription changes, capture, new dependencies, consent
  bypass, deployment, or changes to the pinned upstream API source occurred.

# Agent Notes: Synthetic Map Navigation

- Soundproof registers `/map-sim` with required match/action and optional x/y.
  Actions: create, status, propose, approve, step, cancel, block, unblock, stall.
  Approved-coworker and Manage Server checks apply at runtime; DMs are disabled.
- This is an isolated in-memory sandbox keyed by guild/channel/user/match, not a
  live game adapter. Maximum 100 sandboxes; idle entries expire lazily after 30m.
  No AI API calls, capture, steering inputs, server connection, or Fly deployment.
- `gaming/navigation.ts` implements deterministic four-neighbor BFS, foot-only
  cells, extra vehicle clearance, separated reachable destinations, and sequential
  occupancy checks. Coordinates are grid cells, never calibrated real distances.
  Vehicle turning, continuous physics, full square footprints, and global
  multi-agent deadlock resolution are NOT modeled. Proposal allocation is greedy.
- Movement is manually stepped after explicit approval. Orders expire after two
  minutes when acted on. Blocked/stalled ticks replan and fail after three recovery
  attempts. There is no autonomous background tick or durable queue.
- Verify with `npm test --workspace soundproof`. New tests exercise routing,
  approval, arrival, duplicate ticks, cancellation, timeout, dynamic obstacles,
  bounded stuck recovery, snapshots, and permission defaults. Existing `/ops`
  AI advice and Whisper hearing simulations are not connected to this sandbox.

# Agent Notes: Optimizer Verification and Local Storage

- Optimizer execute metrics now include completed/failed upstream work, cumulative
  latency in milliseconds, and remaining provider cooldowns. Cache hits and shared
  followers are not counted as additional upstream completions; raw acquire-based
  streams retain their own stream metrics. Request keys/content are not exposed.
- Verification: `npm test --workspace soundproof` passed 121 tests with two skipped
  integration tests (Redis public-stat worker and PostgreSQL durable AI). Builds
  also passed for airhornbot, discord-aibot, lkeff-listen, and lastfm-client.
  No live provider request, subscription activation, or deployment was performed.
- Local storage audit on 2026-12-30: F: is a 100 GiB file-backed virtual disk at
  `C:\DeveloperVHD\discord-dev.vhdx`, not another physical SSD. Moving files from
  C: to F: does not reliably reclaim physical disk capacity. Avoid further bulk
  relocation without checking the backing disk and obtaining explicit approval.
- SSD/volume health reports Healthy/OK only; this is not a full hardware test.
  Docker disk-usage inspection failed because Docker Desktop could not start.
  Do not reset Docker, prune volumes, delete files, or compact/detach the active
  development VHDX without explicit approval and a suitable backup/shutdown plan.

# Agent Notes: Testcontainers Matrix and Deployment Blockers

- Root development dependency testcontainers is pinned to 12.2.3 (published Dec 14,
  not the Dec 26 release). Installed with lifecycle scripts disabled and a Dec 23
  resolution cutoff. No dependency policy/override changes were made.
- Root commands: `npm run test:matrix:list`, `npm run test:matrix:unit`, and
  `npm run test:matrix -- redis|ops-ai|all` (choose one target). The matrix runs the
  existing Soundproof Redis queue and PostgreSQL durable-AI integration suites,
  not every workspace's tests. It creates disposable Redis/PostgreSQL containers,
  discovers endpoints, uses fixture providers, avoids repo mounts, and cleans up.
- `scripts/testcontainers-wsl.ps1` defaults to listing suites across Ubuntu,
  Ubuntu-22.04, Debian, and kali-linux; `-Suite all` executes sequentially. Each
  distro needs Linux Node, dependencies, compiled Soundproof tests, and its own
  authenticated Testcontainers runtime. Never target docker-desktop or copy
  authentication files between users/distributions.
- All four Desktop package installation attempts required interactive sudo
  authentication. No successful installation or Cloud login was verified.
  Ubuntu variants/Kali also reported systemd user-session startup problems.
  The local package identifies as Desktop 1.27.0 amd64. Cloud profile selection
  and credentials must remain user-managed; never store tokens in source.
- Soundproof's Docker build now includes current workspace manifests, tests before
  pruning, and excludes root dev dependencies. Its Dockerfile-specific build
  context allowlist excludes secrets and unrelated data. Build from the repo root.
  Fly build paths are relative to soundproof/fly.toml; keep Dockerfile and
  Dockerfile.dockerignore there while passing the monorepo root as build context.
- The release blockers were resolved on 2027-01-01. Root overrides now pin
  undici 6.29.1, ws 8.23.4, @isaacs/nonrecursive-glob-match 1.1.11, and
  REA/Frida minimatch 11.0.25; `npm audit` reports zero vulnerabilities.
- `npm run test:matrix -- all` passed all 16 disposable-container tests
  (PostgreSQL durable AI and Redis public-stat worker) against the local
  Testcontainers runtime. Soundproof passed 125 tests with 2 suite skips in the
  regular run, and all four sibling TypeScript builds passed.
- Remote Fly build-only verification succeeded with zero image vulnerabilities.
  Soundproof deployed to `discord-soundproof-bot` as
  `deployment-01MB8D5JXH5QDYFDG60NRCQ82A`; machine 48edd635c47148 is started and
  its `/health` service check passed. The public health endpoint later reported
  Discord connected and both configured LLM service sets healthy.
- Keep future Fly builds rooted at the monorepo checkout while resolving
  `Dockerfile` and `Dockerfile.dockerignore` relative to `soundproof/fly.toml`.
  Recheck audit and integration gates before every subsequent rollout.

# Agent Notes: Vehicle Signaling

- `/vehicle` provides opt-in infantry-to-driver coordination scoped by guild,
  channel, and match. Both roles require an approved coworker with Manage Server.
- Up to eight named vehicles can participate. Each vehicle has one driver, and
  one ordinary instruction is pending at a time; it expires after two minutes.
  A separate `emergency-stop` can supersede only an ordinary pending
  instruction and remains pending until acknowledged, cancelled, or expired.
  A user cannot drive multiple vehicles, and cancellation/acknowledgement is
  disambiguated by the `vehicle` option.
- `rally` requires bounded game-defined x/y markers, not calibrated coordinates.
  Signal, acknowledgement, and cancellation notifications mention sender/driver;
  status is ephemeral. In-memory crews expire after ten idle minutes.
- This is Discord routing only. There is no AI controller, steering input,
  navigation, voice, gesture/video recognition, game adapter, or live command
  execution. Verify those separately.
- Verification: Soundproof passed 125 tests with 2 integration suites skipped;
  the separate disposable-container matrix passed all 16 integration tests.
  The feature was included in the verified 2027-01-01 Fly deployment.
