# soundproof

Gaming/streaming companion Discord bot. Ingests audio and video frames from a capture client, evaluates them against a rules engine, and posts coaching alerts back to Discord.

## Main features

- **Death postmortems** — correlates recent observations to infer likely causes, repeated-death risk, and preparation steps.
- **AI-assisted situation brief** — `/game brief` uses recent observations only, reports uncertainty, and falls back to local guidance when OpenAI is unavailable.
- **Driving goals and telemetry** — `/game drive` records explicit follow/race/park/assist goals; trusted game adapters can submit bounded vehicle and track state for a short-lived status view. This is advisory only and does not send game controls.
- **Air support call-ins** — `/game air-support` dispatches helicopters/planes on strike, escort, troop transport, recon, repair, and resupply missions with a 9-line-style brief, abort codes, and cooldowns.
- **Deception tactics** — `/game decoy` and `/game tactics` suggest and deploy feints, lures, bait detection, mimicry, and audio/information tricks.
- **Drone / AI threat detection** — vision and audio rules surface drones, UAVs, enemy NPCs, and autonomous threats.
- **Friend/foe contact cues** — consented Discord voice uses Whisper to capture explicit friendly/hostile callouts; aircraft-like acoustic detections stay unidentified until a player identifies them. `/game friend-foe` shows unverified cues for five minutes.
- **Multimodal situation brief** — `/game brief` fuses recent Whisper, audio, vision, and game-telemetry diagnostics; `/game speak` optionally reads the brief aloud on demand.
- **Short-lived world model** — combines visible categories, AudioSet events, fresh vehicle telemetry, and explicit squad callouts with source, rough confidence, age, expiry, and same-channel/game corroboration. It never infers hidden state or allegiance from sound, and only emits verification-oriented advice.
- **Emergency vehicle alerts** — police, ambulance, fire-engine, and aircraft detections trigger Discord messages and optional Pushbullet pushes.
- **Pushbullet integration** — `PUSHBULLET_API_TOKEN` enables operator pushes for deaths, threats, and air-support tasking.

## Commands

- `/game air-support` — call in a mission.
- `/game air-abort` — abort an active asset.
- `/game air-status` — show fleet readiness.
- `/game decoy` — deploy a deception tactic.
- `/game tactics` — get context-aware deception suggestions.
- `/game postmortem` — review the last death analysis.
- `/game brief` — review up to eight cues from the last ten minutes with cautious coaching, without automating gameplay.
- `/game friend-foe` — review recent Whisper callouts and unidentified acoustic contacts.
- `/game speak` — synthesize and play the current situation brief in your voice channel after an explicit request.
- `/game drive goal:status` — inspect the current goal and fresh vehicle telemetry.
- `/game drive goal:follow|race|park|assist` — record an advisory driving goal; follow requires a target.
- `/game drive goal:stop` — clear the current goal.
- `/map-sim match:demo action:create` — open a private sandbox. Send a message with `action:radio-send from:infantry-a to:vehicle-a message:"Crew, status?"`. Use `action:radio-log` for message IDs and `action:radio-ack from:vehicle-a message-id:<id>` to acknowledge as the recipient. Vehicles can send messages back to infantry in the same sandbox.
- `/vehicle` — opt-in infantry-to-driver signaling for up to eight vehicles per match channel. Each vehicle has one driver and one pending ordinary instruction, a separate emergency-stop override, acknowledgement, cancellation, and two-minute expiry. It does not control vehicles.
- `/game notifications` — verify Pushbullet connectivity.
- `/game push-test` — send an explicit test push.
- `/wellness check` — mental-health triage.
- `/wellness resources` — crisis resources.

## Endpoints

- `POST /stream/frame` — ingest a frame (JSON + `x-stream-token`).
- `POST /stream/audio` — ingest a base64 audio clip.
- `GET /stream/friend-foe/status?guildId=...` — fetch short-lived contact cues (`x-stream-token` required).
- `GET /stream/world-state?guildId=...` — fetch current, confidence-decaying observations and advisory suggestions (`x-stream-token` required).
- `POST /stream/driving/state` — submit vehicle position, speed, heading, nearby vehicles/obstacles, and optional track waypoints (JSON + `x-stream-token`).
- `GET /stream/driving/status?guildId=...` — fetch the active goal and fresh telemetry (`x-stream-token` required).
- `GET /health` — service health.
- `GET /metrics` — optimizer queue depth, active work, cache hits, deduplicated calls, cooldown events, and rejections.
- `GET /stream/postmortem?guildId=...` — fetch the latest postmortem.

Driving telemetry payload:

```json
{
  "guildId": "discord-guild-id",
  "channelId": "discord-channel-id",
  "game": "example-racing-game",
  "vehicle": {
    "position": { "x": 12.5, "y": 8.25, "z": 0 },
    "speedMetersPerSecond": 22,
    "headingDegrees": 90
  },
  "nearby": [
    { "type": "vehicle", "label": "teammate", "position": { "x": 15, "y": 9 }, "distanceMeters": 3.2 },
    { "type": "obstacle", "label": "barrier", "position": { "x": 20, "y": 10 } }
  ],
  "track": {
    "name": "example circuit",
    "segment": "north bend",
    "lap": 2,
    "totalLaps": 5,
    "waypoints": [
      { "x": 12, "y": 8 },
      { "x": 13, "y": 9 }
    ]
  }
}
```

Conversation memory uses voice transcripts and audio/game observations only; it does not subscribe to Discord text messages. `/stream start` is coworker-restricted and displays a reminder to inform voice participants and obtain consent. Discord speaking activity and the receiver's one-second silence boundary provide utterance/VAD segmentation; each clip is capped at 20 seconds. Discord's authenticated speaker ID labels each transcript; no voiceprints or biometric embeddings are created. Whisper requires `OPENAI_API_KEY`; `/health` reports whether transcription is configured, how many guilds currently have voice capture active, and whether the Discord client is connected. If Discord login fails, the companion HTTP endpoints remain available and `/health` reports `discord.connected: false`; slash commands and Discord voice features require a valid bot token. `/game brief` considers up to eight cues from the last ten minutes across voice, vision, audio, and telemetry. Friend/foe cues come only from explicit, non-hedged spoken designations; aircraft-like acoustic detections stay unknown until identified. Cues expire after five minutes and do not retain a second copy of the full transcript. Conversation graph memory is in-memory and expires after 30 minutes. `/game speak` is explicit/on-demand, speaks only the brief, and uses OpenAI TTS with a generic voice. Discord bots cannot receive participant camera video directly; a trusted capture client is needed for video frames. Set `CONVERSATION_GRAPH_TOKEN` on both services and optionally restrict channels with `CONVERSATION_GRAPH_CHANNEL_IDS`.

## Scripts

```bash
npm ci
npm run build
npm run test
npm run lint
npm run format:check
```

## Environment variables

See `.env.example`. Key vars:

- `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`
- `STREAM_INGEST_TOKEN`
- `MENTAL_HEALTH_URL`, `AUDIO_EVENTS_URL`
- `OPENAI_API_KEY` (optional; enables AI-assisted `/game brief` and frame descriptions)
- `COWORKER_DISCORD_USER_IDS` (approved Discord IDs allowed to use `/game` coaching commands)
- `PUSHBULLET_API_TOKEN`, `PUSHBULLET_DEVICE_IDEN`
- `REDIS_URL` / `DATABASE_URL` (optional)

## API optimizer and repository assistant

Approved coworkers with Manage Server permission can run `/api status` to inspect optimizer mode and counters, and `/api stats` to request a public Steam, World of Tanks, World of Warships, or YouTube snapshot. `/api stats` requires explicit sharing confirmation. Public Steam snapshots cache for up to five minutes. Public Wargaming and YouTube snapshots cache for up to 30 seconds. AI responses, frames, and voice never enter the optimizer cache.

By default the bot process does the lookup, using its local queue and deduplication. Set `API_OPTIMIZER_REDIS_ENABLED=true` with `REDIS_URL` to share the public result cache in that mode. To run the separate public-stats worker, configure `API_OPTIMIZER_WORKER_ENABLED=true` on the bot and use the same `REDIS_URL` and `API_OPTIMIZER_NAMESPACE` on the bot and worker. Put the public provider keys on the worker. Give deployments with different credentials distinct namespaces. The worker reads only validated public stats requests. Redis coalesces identical requests within a channel, stores public results, and enforces one active request and shared cooldowns per provider across worker replicas. A lookup expires after 12 seconds. It can be requested again after a worker or Redis restart. In worker mode, an unavailable queue responds with an error rather than retrying directly against a provider.

From the monorepo root, use `docker compose -f soundproof/compose.optimizer.yml up --build --scale public-stats-worker=2` for an isolated bot and worker stack. Set `SOUNDPROOF_OPTIMIZER_DISCORD_TOKEN` to a sandbox bot token. Leave it unset to check HTTP startup without signing in to Discord. This profile leaves live AI and other bot operations in the process-local scheduler.

`/repo read` reads approved files when `BOT_REPO_ROOT` points to the repository. `/repo research` requires sharing confirmation and uses OpenAI web search restricted to approved official domains. `/repo draft` proposes a change to one of two statistics or display files. `/repo apply` requires `BOT_REPO_WRITE_ENABLED=true`, the exact patch ID, explicit approval, and an unchanged file revision. Applying a patch edits the local file only. It does not run a shell, commit, push, or deploy.

## Durable operations AI worker tests

Set `SOUNDPROOF_OPS_TEST_DATABASE_URL` to a disposable PostgreSQL 16 database and `SOUNDPROOF_TEST_REDIS_URL` to a local Redis 7 instance. Run `npm run test:ops-ai --workspace soundproof` from the monorepo root. The suite applies the migrations in an isolated schema, starts local OpenAI and Claude HTTP fixtures, and terminates worker processes at the dispatch and result boundaries. The Redis cases use two worker processes, remove a published stream, and verify that PostgreSQL recovery preserves the provider call counts. The test suite uses no Discord or paid provider credentials. The database tests skip when the database URL is unset, and the Redis-specific cases also require the Redis URL.

For the standalone worker stack, set `SOUNDPROOF_OPS_AI_ENCRYPTION_KEY` to a 32-byte key encoded as 64 hex characters and set `SOUNDPROOF_OPS_AI_FIXTURE_URL` to a local HTTP fixture reachable by the containers. Run `docker compose -f soundproof/compose.optimizer.yml --profile ops-ai up --build --scale ops-ai-worker=2 ops-ai-worker`. Compose initializes the worker database on its first start. Apply new migrations explicitly when reusing a database volume. Outside Compose the worker entry point is `node dist/streaming/ops-ai-worker-main.js` from `soundproof`, with `DATABASE_URL`, `REDIS_URL`, `OPS_AI_ENCRYPTION_KEY` and optionally `OPS_AI_NAMESPACE`. Fixture mode uses a placeholder API credential.

Worker replicas share the same database, encryption key and Redis namespace. Use a dedicated database for each independent Ops AI deployment. The PostgreSQL recovery sweep can pick up jobs even when their Redis entries are gone.

Durable `/ops` handlers are exercised through an injected gateway runtime. The live bot remains on its existing path until Discord reply delivery is integrated. If a database restore may have lost acknowledged permits, keep workers and admission stopped until the ledger’s restore quarantine has run and the gateway starts a fresh epoch.

## Testcontainers Cloud matrix

The monorepo root provides `npm run test:matrix:list`, `npm run test:matrix -- redis`, `npm run test:matrix -- ops-ai`, and `npm run test:matrix` for both existing Soundproof integration suites. `npm run test:matrix:unit` verifies the runner without starting containers. Testcontainers 12.2.3 is a root development dependency; it is not part of the bot runtime.

Sign in to Testcontainers Desktop and select **Run with Testcontainers Cloud**, or configure an authenticated Cloud agent in the environment running Node. The runner uses Testcontainers runtime discovery; it does not authenticate an account or certify that a selected runtime is cloud-backed. It creates disposable Redis 7 and PostgreSQL 16 containers, discovers mapped hosts/ports, uses synthetic provider fixtures, and attempts container cleanup on completion or failure. It does not mount the repository, use production databases, or deploy to Fly.

From Windows, `./scripts/testcontainers-wsl.ps1 -Suite all` launches the same suites sequentially in Ubuntu, Ubuntu-22.04, Debian, and kali-linux. The default invocation only lists suites. Each distribution needs its own Linux Node.js installation, dependencies, access to the compiled Soundproof tests, and authenticated Testcontainers runtime configuration. Docker Desktop's internal distribution is excluded. Installing the Desktop package requires local sudo authentication; signing in and selecting a Cloud billing profile remain user actions. Cross-distribution and cloud-backed execution must be verified separately; the launcher alone does not establish compatibility or successful installation.

## Notes

Diagnostic, air-wing, and world-model state are process-local, so history resets when the Fly machine restarts. Visual observations expire after one minute, audio observations after 90 seconds, voice callouts after five minutes, and telemetry observations after 30 seconds. Confidence scores are rough model/callout indicators, not calibrated probabilities; independent source agreement is surfaced, not treated as proof.
Driving goals expire after 30 minutes and vehicle telemetry after 30 seconds; both are process-local. A game-specific plugin/mod/replay adapter must provide state. This is an intent/telemetry foundation, not a planner or driver AI; voice transcripts do not automatically set goals. No game-input automation is included.

## Docker and Fly.io

Build locally from the monorepo root. The Dockerfile-specific allowlist excludes local environment files, caches, nested checkouts, and unrelated source from the build context. The build runs the offline test suite before pruning development dependencies.

```bash
docker build -f soundproof/Dockerfile -t soundproof .
docker run --env-file soundproof/.env -p 127.0.0.1:3000:3000 soundproof
```

Validate and deploy from the monorepo root after resolving release-blocking dependency advisories. Secrets are managed separately in Fly; do not put credentials in the image or `fly.toml`. The standalone deployment uses the process-local optimizer unless a separately verified Redis worker deployment is explicitly configured.

```bash
fly config validate --config soundproof/fly.toml
fly deploy --config soundproof/fly.toml .
```

Configure `OPENAI_API_KEY` as a Fly secret on the target app to enable the AI advisor; otherwise `/game brief` uses its local evidence-only fallback.
Configure `COWORKER_DISCORD_USER_IDS` on Fly as well so approved users can access the coaching command. `/reason` separately requires `CLAUDE_API_KEY`; without it, that command reports that it is unavailable while the bot's other commands continue running.
