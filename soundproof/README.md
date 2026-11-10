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

## Notes

Diagnostic, air-wing, and world-model state are process-local, so history resets when the Fly machine restarts. Visual observations expire after one minute, audio observations after 90 seconds, voice callouts after five minutes, and telemetry observations after 30 seconds. Confidence scores are rough model/callout indicators, not calibrated probabilities; independent source agreement is surfaced, not treated as proof.
Driving goals expire after 30 minutes and vehicle telemetry after 30 seconds; both are process-local. A game-specific plugin/mod/replay adapter must provide state. This is an intent/telemetry foundation, not a planner or driver AI; voice transcripts do not automatically set goals. No game-input automation is included.

## Docker and Fly.io

Build locally from the soundproof directory:

```bash
docker build -t soundproof .
docker run --env-file .env -p 3000:3000 soundproof
```

Deploy to the configured Fly app from this directory. Secrets are managed separately in Fly; do not put credentials in the image or `fly.toml`.

```bash
fly deploy
```

Configure `OPENAI_API_KEY` as a Fly secret on the target app to enable the AI advisor; otherwise `/game brief` uses its local evidence-only fallback.
Configure `COWORKER_DISCORD_USER_IDS` on Fly as well so approved users can access the coaching command. `/reason` separately requires `CLAUDE_API_KEY`; without it, that command reports that it is unavailable while the bot's other commands continue running.
