# Discord Bank Scanner & Sequencer

Monitors Discord channels `lounge1`-`lounge6`, runs each message through a
local LLM for triage ("granulization"), converts speakable text to audio,
and files samples into per-bank priority read-queues in Redis.

## Pipeline

```
Discord (lounge1-6)
  -> scanner (Node.js/discord.js)       LPUSH ingest:raw
  -> processor (Python + Ollama)         LPUSH granulized:raw
  -> sequencer (Python + Piper TTS)      ZADD readqueue:bank<N>
  -> [playback client — not included, see Known Gaps]
```

## Setup

1. `cp .env.example .env` and fill in `DISCORD_TOKEN` / `DISCORD_GUILD_ID`.
2. Pull an Ollama model on first boot (the compose file starts Ollama but
   doesn't pre-pull a model):
   ```
   docker compose up -d ollama
   docker compose exec ollama ollama pull llama3.2:3b
   ```
3. Download a Piper voice into `sequencer/voices/` (not baked into the
   image — see Known Gaps):
   ```
   mkdir -p sequencer/voices
   curl -L -o sequencer/voices/en_US-lessac-medium.onnx \
     https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx
   curl -L -o sequencer/voices/en_US-lessac-medium.onnx.json \
     https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json
   ```
   Then add `- ./sequencer/voices:/app/voices` to the `sequencer` service's
   volumes in `docker-compose.yml`.
4. `docker compose up -d --build`

## Redis layout

| Key | Type | Written by | Read by |
|---|---|---|---|
| `ingest:raw` | list | scanner | processor |
| `granulized:raw` | list | processor | sequencer |
| `readqueue:bank<N>` | sorted set (score = -priority, tiebreak by timestamp) | sequencer | playback client |

`sequencer/pop_next.py <bank>` atomically pops the highest-priority sample
for a bank (`ZPOPMIN`) — call it from whatever plays the audio out.

## Known gaps vs. the plan

- **Playback client is out of scope.** Nothing currently consumes
  `readqueue:bank<N>` and plays audio into a voice channel. `pop_next.py`
  is the integration point.
- **Piper voice model isn't baked into the sequencer image** — it's a
  ~60MB download per voice, so it's fetched manually and mounted (step 3
  above) rather than embedded in the Dockerfile.
- **`coqui` TTS engine is stubbed but not implemented** — only `piper` works.
- **`granulization` is my interpretation** of the plan's term: the LLM
  rewrites each message for TTS, scores it 1-10 for read priority, and can
  flag it non-speakable (skip). Correct me if you meant something else —
  e.g. batching multiple messages into one utterance ("granules") rather
  than per-message scoring.
- **No consumer group / at-least-once guarantees** on the Redis lists —
  a crash between `BRPOP` and finishing processing loses that message.
  Fine for a first pass; swap to Redis Streams + consumer groups if that
  matters.
- **No retry/backoff on Ollama or Piper failures** beyond a single
  try/except fallback (processor falls back to raw text; sequencer just
  drops the message and logs).
