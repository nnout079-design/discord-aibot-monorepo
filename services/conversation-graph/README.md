# Conversation graph

This service groups voice transcripts, game telemetry, and audio observations into short-lived, reply-aware exchanges. The Fly configuration enables only the `voice`, `game`, and `audio` sources; Discord text messages are not read or ingested. It uses reply links, mentions, shared terms, participant continuity, channel/thread boundaries, recency, and a small topic tag for air, ground, logistics, or social discussion.

## Enablement

The service is included in the `deploy/matrix` image and runs on loopback at port `8200`. For local use, build/run this folder's Dockerfile and set these variables on soundproof and the graph service:

- `CONVERSATION_GRAPH_URL` — graph API URL.
- `CONVERSATION_GRAPH_TOKEN` or `STREAM_INGEST_TOKEN` — required shared service token. Protected routes fail closed when it is absent.
- `CONVERSATION_GRAPH_SOURCES` — allowed source types. Fly defaults to `voice,game,audio`.
- `CONVERSATION_GRAPH_CHANNEL_IDS` — optional comma-separated channel restriction. When unset, the authenticated bot's explicit `/stream start` voice-channel action is the opt-in boundary.

Soundproof does not request Discord's **Message Content** intent in media-only mode. Voice transcript ingestion runs only while an approved operator has started `/stream start` from a voice channel. The bot associates transcripts and audio observations with the voice channel ID and reminds the operator to inform participants and get consent. Discord bots cannot receive participant camera video directly; an external capture client is required for video frames.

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
