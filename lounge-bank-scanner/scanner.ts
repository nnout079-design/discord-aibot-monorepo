import type { Bank, ConversationScore, ScanConfig } from "./types";
import { BankStore } from "./bank";
import { analyzeWithFallback } from "./providers";

const DEFAULT_CONFIG: ScanConfig = {
  windowMs: 5 * 60_000,
  minMessages: 4,
  weights: { volume: 0.2, engagement: 0.3, sentiment: 0.2, topicRelevance: 0.3 },
  topics: [],
};

function normalize(value: number, max: number): number {
  return max <= 0 ? 0 : Math.min(1, value / max);
}

/** Scan a single bank, scoring every candidate slice within it. */
export async function scanBank(
  bank: Bank,
  store: BankStore,
  config: ScanConfig = DEFAULT_CONFIG,
): Promise<ConversationScore[]> {
  const slices = store.slicesFor(bank, config);
  const scores: ConversationScore[] = [];

  for (const slice of slices) {
    const durationMin = Math.max(
      1 / 60,
      (slice.messages[slice.messages.length - 1].createdAt - slice.messages[0].createdAt) / 60_000,
    );
    const volume = normalize(slice.messages.length / durationMin, 20); // cap at 20 msg/min
    const reactionsAndReplies = slice.messages.reduce(
      (sum, m) => sum + m.reactionCount + (m.replyToId ? 1 : 0),
      0,
    );
    const engagement = normalize(reactionsAndReplies / slice.messages.length, 5);

    const analysis = await analyzeWithFallback(slice.messages, config.topics);
    const sentimentNorm = (analysis.sentiment + 1) / 2; // -1..1 -> 0..1

    const w = config.weights;
    const total =
      w.volume * volume +
      w.engagement * engagement +
      w.sentiment * sentimentNorm +
      w.topicRelevance * analysis.topicRelevance;

    scores.push({
      slice,
      volume,
      engagement,
      sentiment: analysis.sentiment,
      topicRelevance: analysis.topicRelevance,
      total,
      tier: analysis.tier,
      summary: analysis.summary,
    });
  }

  return scores;
}

/**
 * Scan every bank across every connected guild ("all lounges as banks"),
 * distributing the work across whatever host calls this — run this fn
 * separately on Mac and Windows Server against disjoint guild sets to
 * split load across the two machines.
 */
export async function scanAllBanks(
  store: BankStore,
  config: ScanConfig = DEFAULT_CONFIG,
): Promise<ConversationScore[]> {
  const results = await Promise.all(
    store.allBanks().map((bank) => scanBank(bank, store, config)),
  );
  return results.flat().sort((a, b) => b.total - a.total);
}

export function topHighlight(scores: ConversationScore[]): ConversationScore | null {
  return scores[0] ?? null;
}

export { DEFAULT_CONFIG };
