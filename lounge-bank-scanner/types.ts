export interface BankMessage {
  id: string;
  channelId: string;
  guildId: string;
  authorId: string;
  content: string;
  createdAt: number; // epoch ms
  reactionCount: number;
  replyToId: string | null;
}

/** Rolling buffer of recent messages for one channel ("lounge"). */
export interface Bank {
  channelId: string;
  guildId: string;
  messages: BankMessage[]; // capped, oldest-first
}

export interface ConversationSlice {
  bank: Bank;
  messages: BankMessage[]; // contiguous window within the bank
}

export interface ConversationScore {
  slice: ConversationSlice;
  volume: number;       // messages / minute, normalized 0-1
  engagement: number;   // reactions+replies per message, normalized 0-1
  sentiment: number;    // -1..1, from provider
  topicRelevance: number; // 0-1, from provider, relative to configured topics
  total: number;         // weighted composite
  tier: "allied" | "axis" | "heuristic";
  summary: string;       // one-line highlight text for notifications
}

export interface ScanConfig {
  windowMs: number;          // how far back a slice can span, e.g. 5 * 60_000
  minMessages: number;       // ignore slices below this size
  weights: { volume: number; engagement: number; sentiment: number; topicRelevance: number };
  topics: string[];          // e.g. ["deployment", "bug", "release"]
}
