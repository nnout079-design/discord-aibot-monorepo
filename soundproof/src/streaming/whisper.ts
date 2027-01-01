import OpenAI, { toFile } from "openai";
import { apiOptimizer } from "./api-optimizer";

export interface TranscriptionResult {
  text: string;
  language: string;
  confidence?: number;
}

interface TranscriptionSegmentScore {
  avg_logprob: number;
  no_speech_prob: number;
  start: number;
  end: number;
}

export function estimateTranscriptionConfidence(
  segments: TranscriptionSegmentScore[] | undefined
): number | undefined {
  if (!segments?.length) return undefined;

  let weightedScore = 0;
  let totalWeight = 0;
  for (const segment of segments) {
    if (
      !Number.isFinite(segment.avg_logprob) ||
      !Number.isFinite(segment.no_speech_prob) ||
      segment.no_speech_prob < 0 ||
      segment.no_speech_prob > 1
    ) {
      continue;
    }

    const weight =
      Number.isFinite(segment.start) && Number.isFinite(segment.end) && segment.end > segment.start
        ? segment.end - segment.start
        : 1;
    const score = Math.exp(Math.min(0, segment.avg_logprob)) * (1 - segment.no_speech_prob);
    weightedScore += score * weight;
    totalWeight += weight;
  }

  return totalWeight ? weightedScore / totalWeight : undefined;
}

export async function transcribeAudio(audio: Buffer, filename = "discord-audio.wav"): Promise<TranscriptionResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not configured");
  }

  const client = new OpenAI({ apiKey, timeout: 30000, maxRetries: 0 });
  const result = await apiOptimizer.execute({
    provider: "openai", scope: "voice", key: "transcription", priority: "live", timeoutMs: 30000,
    run: async signal => client.audio.transcriptions.create({
      file: await toFile(audio, filename),
      model: "whisper-1",
      response_format: "verbose_json",
    }, { signal }),
  });

  return {
    text: result.text,
    language: result.language,
    ...(result.segments ? { confidence: estimateTranscriptionConfidence(result.segments) } : {}),
  };
}
