import type { BankMessage } from "./types";

export interface AnalysisResult {
  sentiment: number;       // -1..1
  topicRelevance: number;  // 0..1
  summary: string;
  tier: "allied" | "axis" | "heuristic";
}

export interface Provider {
  tier: "allied" | "axis";
  analyze(messages: BankMessage[], topics: string[]): Promise<AnalysisResult>;
}

/**
 * TODO(verify): wire to whatever client soundproof's allied-axis-intelligence.ts
 * already instantiates for OpenAI, so config/keys aren't duplicated.
 */
export const alliedProvider: Provider = {
  tier: "allied",
  async analyze(messages, topics) {
    const text = messages.map((m) => m.content).join("\n").slice(0, 4000);
    // Replace with real OpenAI call — placeholder shape only.
    const res = await callOpenAI(text, topics);
    return { ...res, tier: "allied" };
  },
};

/**
 * TODO(verify): wire to soundproof's Anthropic client/rank-6 Axis system.
 */
export const axisProvider: Provider = {
  tier: "axis",
  async analyze(messages, topics) {
    const text = messages.map((m) => m.content).join("\n").slice(0, 4000);
    const res = await callAnthropic(text, topics);
    return { ...res, tier: "axis" };
  },
};

/** No-LLM fallback: keyword + reaction based, always available, zero cost. */
export function heuristicAnalyze(messages: BankMessage[], topics: string[]): AnalysisResult {
  const text = messages.map((m) => m.content.toLowerCase()).join(" ");
  const topicHits = topics.filter((t) => text.includes(t.toLowerCase())).length;
  const topicRelevance = topics.length ? Math.min(1, topicHits / topics.length) : 0;

  const positiveWords = ["nice", "great", "gg", "lol", "haha", "awesome"];
  const negativeWords = ["ugh", "wtf", "annoying", "rage", "toxic"];
  const posHits = positiveWords.filter((w) => text.includes(w)).length;
  const negHits = negativeWords.filter((w) => text.includes(w)).length;
  const sentiment = Math.max(-1, Math.min(1, (posHits - negHits) / Math.max(1, messages.length)));

  return {
    sentiment,
    topicRelevance,
    summary: messages[messages.length - 1]?.content.slice(0, 120) ?? "",
    tier: "heuristic",
  };
}

/** Try Allied → Axis → heuristic in order; never throws. */
export async function analyzeWithFallback(
  messages: BankMessage[],
  topics: string[],
): Promise<AnalysisResult> {
  for (const provider of [alliedProvider, axisProvider]) {
    try {
      return await provider.analyze(messages, topics);
    } catch {
      continue; // next tier
    }
  }
  return heuristicAnalyze(messages, topics);
}

// --- placeholders: point these at real clients before shipping ---
async function callOpenAI(_text: string, _topics: string[]): Promise<Omit<AnalysisResult, "tier">> {
  throw new Error("callOpenAI not wired — see TODO(verify)");
}
async function callAnthropic(_text: string, _topics: string[]): Promise<Omit<AnalysisResult, "tier">> {
  throw new Error("callAnthropic not wired — see TODO(verify)");
}
