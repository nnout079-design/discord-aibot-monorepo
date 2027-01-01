import Anthropic from "@anthropic-ai/sdk";
import { apiOptimizer } from "../../streaming/api-optimizer";

export function claudeStyleInstructions(style = process.env.BOT_RESPONSE_STYLE ?? "neutral"): string {
  const tone = style === "dark-gaming" ? "Use cool-headed confidence, dry Marine-style gallows humour, and fictional gaming absurdity; at most one short aside after useful information." : style === "cool" ? "Be relaxed, concise, competent, and lightly witty without bravado or trying too hard." : "Use concise, neutral language.";
  return `${tone} Never change facts, numbers, uncertainty, or required output formats for style. No humour in reload/readiness warnings, safety, moderation, mental-health support, errors, or structured JSON. Do not mock real players, protected groups, disabilities, or real tragedies; do not impersonate a named character or pretend to be human. If in doubt, stay factual and omit jokes.`;
}

export interface ClaudeResponse {
  answer: string;
  reasoning: string;
  confidence: number;
}
export class ClaudeEngine {
  private client: Anthropic;
  private model = "claude-opus-4-1";
  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey, timeout: 15000, maxRetries: 0 });
  }
  async query(prompt: string): Promise<ClaudeResponse> {
    try {
      const message = await apiOptimizer.execute({
        provider: "claude", scope: "soundproof-reasoning", key: "query", priority: "background",
        run: signal => this.client.messages.create({
          model: this.model,
          max_tokens: 1024,
          system: claudeStyleInstructions(),
          messages: [{ role: "user", content: prompt }],
        }, { signal }),
      });
      const answer = message.content[0].type === "text" ? message.content[0].text : "";
      return { answer, reasoning: "", confidence: 0.9 };
    } catch {
      throw new Error("Claude query unavailable.");
    }
  }
  async reasonWithThinking(prompt: string): Promise<ClaudeResponse> {
    try {
      const systemPrompt = `You are a helpful AI assistant. When answering: think step by step, consider perspectives, provide reasoning. Format as: THINKING: [steps] ANSWER: [answer]`;
      const message = await apiOptimizer.execute({
        provider: "claude", scope: "soundproof-reasoning", key: "analysis", priority: "background",
        run: signal => this.client.messages.create({
          model: this.model,
          max_tokens: 2048,
          system: `${systemPrompt} ${claudeStyleInstructions()}`,
          messages: [{ role: "user", content: prompt }],
        }, { signal }),
      });
      const content = message.content[0].type === "text" ? message.content[0].text : "";
      const thinkingMatch = content.match(/THINKING:\s*([\s\S]*?)(?=ANSWER:|$)/);
      const answerMatch = content.match(/ANSWER:\s*([\s\S]*?)$/);
      const reasoning = thinkingMatch ? thinkingMatch[1].trim() : "";
      const answer = answerMatch ? answerMatch[1].trim() : content;
      return { answer, reasoning, confidence: 0.92 };
    } catch {
      throw new Error("Claude reasoning unavailable.");
    }
  }
  isQuery(text: string): boolean {
    const patterns = [/explain|describe|analyze|summarize|think|reason/i, /what.*think|how.*work|why/i];
    return patterns.some((p) => p.test(text));
  }
}
