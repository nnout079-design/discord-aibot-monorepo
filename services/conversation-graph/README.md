# Conversation graph

The graph accepts only configured source types. Fly defaults to media-only (`voice,game,audio`); text-chat ingestion is disabled. A channel allowlist may be configured with `CONVERSATION_GRAPH_CHANNEL_IDS`. If it is empty, the bot's coworker-only `/stream start` command is the voice-channel opt-in gate.

Voice transcripts are created only after an operator runs `/stream start` while in a voice channel. The bot associates transcript and audio observations with the Discord voice-channel ID; the text channel is used only for the existing transcript display. The command reminds operators to inform participants and obtain consent before starting. Discord does not provide bots direct access to participant camera video. An external capture client is required to send video frames to `/stream/frame`.

Configure `CONVERSATION_GRAPH_URL`, `CONVERSATION_GRAPH_TOKEN`, `CONVERSATION_GRAPH_CHANNEL_IDS`, and `CONVERSATION_GRAPH_SOURCES` on the bot. Set the same token on the graph service. Protected endpoints fail closed without a token and source policy is enforced on every ingest. The in-memory graph clears on restart.
