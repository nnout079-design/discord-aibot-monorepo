# Conversation graph

This service groups opted-in Discord text messages, voice transcripts, game telemetry, and audio observations into short-lived, reply-aware exchanges. It uses reply links, mentions, shared terms, participant continuity, channel/thread boundaries, and recency. A small deterministic topic tag separates air, ground, logistics, and social discussion; it is a routing hint, not a claim about game state.

## Enablement

The service is included in the `deploy/matrix` image and runs on loopback at port `8200`. For local use, build/run this folder's Dockerfile and set these variables on soundproof and the graph service:

- `CONVERSATION_GRAPH_URL` — graph API URL.
- `STREAM_INGEST_TOKEN` — required shared service token. Protected routes fail closed when it is absent.
- `CONVERSATION_GRAPH_CHANNEL_IDS` — comma-separated Discord text-channel IDs to opt into. The default is empty, which disables ingestion.

Soundproof also needs Discord's **Message Content** privileged intent enabled. Voice transcript ingestion only runs while the existing voice-transcription feature is active, and only when its associated text channel is allowlisted. Opt in only channels whose members have been informed about this processing.

## API

- `POST /ingest` — ingest one bounded text or voice message.
- `GET /conversations?guild_id=...` — list active branches and topic tags.
- `GET /branch/{conversation_id}` — retrieve a branch for a trusted companion/TTS client.
- `GET /tts/next?guild_id=...` — retrieve the highest-ranked active exchange.
- `DELETE /messages/{message_id}` — immediately redact a deleted Discord message.
- `POST /privacy/delete-user?guild_id=...&user_id=...` — redact a user's in-memory messages.
- `GET /health` — public liveness and aggregate counts; no message content.

Protected routes require `x-stream-token`. Keep this API on loopback or behind a trusted network boundary; the service token grants access across the configured channels.

## Scope and retention

The current graph is process-local and expires inactive conversations after 30 minutes. Restarts clear all content. It does not create long-term player profiles, infer emotions or relationships, generate autonomous replies, synthesize human-like mistakes, or estimate aerial dominance. TTS receives ordered exchanges with source attribution, but voice rendering and speaker personas are separate work. The supplied PostgreSQL schema is a future persistence design, not yet connected to this service.
