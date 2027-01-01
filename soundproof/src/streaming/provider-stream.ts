import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { TextStreamSource } from "./text-stream";
import { apiOptimizer } from "./api-optimizer";

export interface ProviderDispatch {
  model: string;
  beforeSend(signal: AbortSignal): Promise<void>;
  onRequestId(id: string): Promise<void>;
  connection?: { apiKey: string; baseURL: string };
}

const noRedirects: typeof fetch = (input, init) => fetch(input, { ...init, redirect: "error" });
export const OPS_AI_MODELS = { openai: "gpt-4o-mini", claude: "claude-opus-4-1" } as const;

export function providerTextStream(
  provider: "openai" | "claude", system: string, content: string, dispatch?: ProviderDispatch,
): TextStreamSource {
  return async function* (signal) {
    const release = await apiOptimizer.acquire(provider, "live", signal);
    const options = {
      timeout: 15000, maxRetries: 0,
      ...(dispatch ? { fetch: noRedirects, baseURL: dispatch.connection?.baseURL } : {}),
    };
    const beforeSend = async () => {
      signal.throwIfAborted();
      await dispatch?.beforeSend(signal);
      signal.throwIfAborted();
    };
    try {
      if (provider === "openai") {
        const apiKey = dispatch?.connection?.apiKey ?? process.env.OPENAI_API_KEY;
        if (!apiKey) throw new Error("Provider not configured.");
        const client = new OpenAI({ ...options, apiKey });
        await beforeSend();
        const { data: stream, request_id } = await client.chat.completions.create({
          model: dispatch?.model ?? OPS_AI_MODELS.openai, max_tokens: 450, stream: true, stream_options: { include_usage: true },
          messages: [{ role: "system", content: system }, { role: "user", content }],
        }, { signal }).withResponse();
        if (request_id && dispatch) await dispatch.onRequestId(request_id);
        let complete = false;
        for await (const chunk of stream) {
          if (chunk.usage) yield { type: "usage", input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens };
          const choice = chunk.choices[0];
          if (choice?.delta.content) yield { type: "text", text: choice.delta.content };
          if (choice?.finish_reason) {
            if (choice.finish_reason !== "stop") throw new Error("Provider response incomplete.");
            complete = true;
          }
        }
        if (complete) yield { type: "complete" };
        return;
      }
      const apiKey = dispatch?.connection?.apiKey ?? process.env.CLAUDE_API_KEY ?? process.env.ANTHROPIC_API_KEY;
      if (!apiKey) throw new Error("Provider not configured.");
      const client = new Anthropic({ ...options, apiKey });
      await beforeSend();
      const { data: stream, request_id } = await client.messages.create({
        model: dispatch?.model ?? OPS_AI_MODELS.claude, max_tokens: 450, stream: true, system,
        messages: [{ role: "user", content }],
      }, { signal }).withResponse();
      if (request_id && dispatch) await dispatch.onRequestId(request_id);
      let stopped = false;
      let input: number | undefined;
      for await (const event of stream) {
        if (event.type === "message_start") input = event.message.usage.input_tokens;
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield { type: "text", text: event.delta.text };
        if (event.type === "message_delta") {
          yield { type: "usage", input, output: event.usage.output_tokens };
          if (event.delta.stop_reason) {
            if (event.delta.stop_reason !== "end_turn") throw new Error("Provider response incomplete.");
            stopped = true;
          }
        }
        if (event.type === "message_stop" && stopped) yield { type: "complete" };
      }
    } catch (error) {
      apiOptimizer.observeError(provider, error);
      throw error;
    } finally {
      release();
    }
  };
}
