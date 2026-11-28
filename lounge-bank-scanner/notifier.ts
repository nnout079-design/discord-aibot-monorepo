import type { ConversationScore } from "./types";

export interface NotifierAdapter {
  /** Send the resolved highlight instead of the raw message that would have notified. */
  sendHighlight(guildId: string, targetChannelId: string, highlight: ConversationScore): Promise<void>;
}

/**
 * Call this in place of your existing "new message -> notify" path.
 * TODO(verify): map to each bot's actual notification dispatch —
 * overmoderator, airhornbot, calm-discord-bot, discord-hub each likely
 * have their own send-notification function; this swaps their payload,
 * not their trigger.
 */
export async function replaceNotificationWithHighlight(
  guildId: string,
  targetChannelId: string,
  scores: ConversationScore[],
  adapter: NotifierAdapter,
  minScoreThreshold = 0.35,
): Promise<boolean> {
  const best = scores[0];
  if (!best || best.total < minScoreThreshold) {
    return false; // nothing worth surfacing — suppress notification entirely
  }
  await adapter.sendHighlight(guildId, targetChannelId, best);
  return true;
}
