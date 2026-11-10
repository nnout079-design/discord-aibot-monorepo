import { Message } from "discord.js";

interface ConversationIngest {
  id: string;
  guildId: string;
  channelId: string;
  authorId: string;
  content: string;
  timestamp: number;
  replyTo?: string;
  mentions?: string[];
  threadId?: string;
  source: "text" | "voice" | "game" | "audio";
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
  const baseUrl = process.env.CONVERSATION_GRAPH_URL?.replace(/\/$/, "");
  if (!baseUrl || !configuredChannelIds().has(input.channelId)) return;

  const token = process.env.STREAM_INGEST_TOKEN;
  if (!token) {
    console.error("Conversation graph is enabled but STREAM_INGEST_TOKEN is not configured.");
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
        reply_to: input.replyTo,
        mentions: input.mentions ?? [],
        thread_id: input.threadId,
        source: input.source,
      }),
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      throw new Error(`conversation graph returned HTTP ${response.status}`);
    }
  } catch (error) {
    console.error("Conversation graph ingestion failed:", error);
  }
}

export async function redactConversationMessage(messageId: string, channelId: string): Promise<void> {
  const baseUrl = process.env.CONVERSATION_GRAPH_URL?.replace(/\/$/, "");
  const token = process.env.STREAM_INGEST_TOKEN;
  if (!baseUrl || !token || !configuredChannelIds().has(channelId)) return;

  try {
    const response = await fetch(`${baseUrl}/messages/${encodeURIComponent(messageId)}`, {
      method: "DELETE",
      headers: { "x-stream-token": token },
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      throw new Error(`conversation graph returned HTTP ${response.status}`);
    }
  } catch (error) {
    console.error("Conversation graph message redaction failed:", error);
  }
}

export function ingestDiscordMessage(message: Message): void {
  if (!message.guildId || message.author.bot || message.webhookId) return;
  if (!message.content.trim()) return;

  void ingestConversationMessage({
    id: message.id,
    guildId: message.guildId,
    channelId: message.channelId,
    authorId: message.author.id,
    content: message.content,
    timestamp: message.createdTimestamp,
    replyTo: message.reference?.messageId ?? undefined,
    mentions: [...message.mentions.users.keys()],
    threadId: message.channel.isThread() ? message.channelId : undefined,
    source: "text",
  });
}
