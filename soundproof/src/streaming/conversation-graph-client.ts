type ConversationSource = "text" | "voice" | "game" | "audio";

const SUPPORTED_SOURCES: readonly ConversationSource[] = ["text", "voice", "game", "audio"];

interface ConversationIngest {
  id: string;
  guildId: string;
  channelId: string;
  authorId: string;
  content: string;
  timestamp: number;
  source: ConversationSource;
}

function configuredSources(): Set<ConversationSource> {
  const configured = process.env.CONVERSATION_GRAPH_SOURCES;
  if (!configured?.trim()) return new Set(SUPPORTED_SOURCES);

  const sources = new Set<ConversationSource>();
  for (const source of configured.split(",").map(value => value.trim()).filter(Boolean)) {
    if (!(SUPPORTED_SOURCES as readonly string[]).includes(source)) {
      throw new Error(`Unsupported conversation graph source: ${source}`);
    }
    sources.add(source as ConversationSource);
  }
  return sources;
}

function configuredChannelIds(): Set<string> {
  return new Set(
    (process.env.CONVERSATION_GRAPH_CHANNEL_IDS ?? "")
      .split(",")
      .map(channelId => channelId.trim())
      .filter(Boolean),
  );
}

export async function ingestConversationMessage(input: ConversationIngest): Promise<void> {
  if (!configuredSources().has(input.source)) return;
  const baseUrl = process.env.CONVERSATION_GRAPH_URL?.replace(/\/$/, "");
  if (!baseUrl) return;
  const channelIds = configuredChannelIds();
  if (channelIds.size > 0 && !channelIds.has(input.channelId)) return;

  const token = process.env.CONVERSATION_GRAPH_TOKEN || process.env.STREAM_INGEST_TOKEN;
  if (!token) {
    console.error("Conversation graph is enabled but no graph service token is configured.");
    return;
  }

  try {
    const response = await fetch(`${baseUrl}/ingest`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-stream-token": token },
      body: JSON.stringify({
        id: input.id,
        guild_id: input.guildId,
        channel_id: input.channelId,
        author_id: input.authorId,
        content: input.content.slice(0, 4000),
        ts: input.timestamp / 1000,
        source: input.source,
      }),
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) throw new Error(`conversation graph returned HTTP ${response.status}`);
  } catch (error) {
    console.error("Conversation graph ingestion failed:", error);
  }
}
