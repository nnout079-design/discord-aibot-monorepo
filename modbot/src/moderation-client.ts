import { readBoundedJson } from './http-json';
import { scan } from './scanner';

export type ModerationProvider = 'local' | 'openai';

export function moderationProvider(): ModerationProvider {
  const provider = process.env.VOICE_MODERATION_PROVIDER?.trim() || 'local';
  if (provider !== 'local' && provider !== 'openai') throw new Error('VOICE_MODERATION_PROVIDER must be local or openai.');
  return provider;
}

export function validateModerationProvider(provider: ModerationProvider): void {
  if (provider === 'openai' && !process.env.OPENAI_API_KEY?.trim()) throw new Error('OpenAI transcript moderation requires OPENAI_API_KEY. No audio capture was started.');
}

export function moderationDisclosure(provider: ModerationProvider): string {
  return provider === 'openai'
    ? 'Audio stays on our Whisper service on Fly. Transcripts are sent to OpenAI for moderation alongside local language rules; no Discord identifiers are added to those requests. OpenAI retention policies apply.'
    : 'Transcripts are not sent to OpenAI. They are checked against local language rules, not a general-purpose toxicity or threat classifier.';
}

export function moderationFailureNotice(provider: ModerationProvider): string {
  return `Voice review unavailable (${provider === 'openai' ? 'OpenAI moderation + local rules' : 'local rules'}). At least one clip was not fully reviewed or its alert could not be delivered. Do not interpret a missing alert as safe. No automatic action was taken.`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export async function moderateTranscript(text: string, signal: AbortSignal, provider: ModerationProvider): Promise<string[]> {
  validateModerationProvider(provider);
  if (signal.aborted) throw new Error('Voice moderation request aborted.');
  if (!text.trim()) return [];
  if (text.length > 12000) throw new Error('Transcript exceeded the moderation size limit.');
  const tier = scan(text);
  const categories = tier ? [`language-${tier.toLowerCase()}`] : [];
  if (provider === 'local') return categories;
  let response: Response;
  try {
    response = await fetch('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY!.trim()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'omni-moderation-latest', input: text }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      redirect: 'error',
    });
  } catch {
    throw new Error('OpenAI moderation request failed. No safety verdict is available.');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('OpenAI moderation request failed. No safety verdict is available.');
  }
  const body = await readBoundedJson(response, 'OpenAI moderation');
  if (!isObject(body) || !Array.isArray(body.results) || body.results.length !== 1) throw new Error('Invalid OpenAI moderation response.');
  const result: unknown = body.results[0];
  if (!isObject(result) || typeof result.flagged !== 'boolean' || !isObject(result.categories)) throw new Error('Invalid OpenAI moderation response.');
  const entries = Object.entries(result.categories);
  if (!entries.length || entries.length > 24 || entries.some(([name, value]) => !/^[a-z][a-z0-9/-]{0,47}$/.test(name) || typeof value !== 'boolean')) throw new Error('Invalid OpenAI moderation categories.');
  const flagged = entries.filter(([, value]) => value).map(([name]) => `openai-${name}`);
  if (result.flagged && !flagged.length) flagged.push('openai-flagged');
  return [...categories, ...flagged];
}
