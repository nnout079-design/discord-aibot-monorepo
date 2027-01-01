import { readBoundedJson } from './http-json';

export function whisperConfigured(): boolean {
  return Boolean(process.env.WHISPER_URL && process.env.WHISPER_API_TOKEN);
}

function endpoint(path: string): URL {
  if (!whisperConfigured()) throw new Error('Set WHISPER_URL and WHISPER_API_TOKEN for self-hosted Whisper.');
  const url = new URL(process.env.WHISPER_URL!);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('WHISPER_URL must be an HTTP(S) service origin without credentials or a path.');
  }
  return new URL(path, url);
}

export async function ensureWhisperReady(): Promise<void> {
  const response = await fetch(endpoint('/health'), { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok) throw new Error('Self-hosted Whisper is unavailable.');
  await response.body?.cancel();
}

export async function transcribeWithWhisper(audio: Buffer, signal: AbortSignal): Promise<string> {
  const response = await fetch(endpoint('/transcribe'), {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.WHISPER_API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ audio_base64: audio.toString('base64') }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    redirect: 'error',
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error('Self-hosted Whisper request failed.');
  }
  const result = await readBoundedJson(response, 'Whisper');
  if (!result || typeof result !== 'object' || !('text' in result) || typeof result.text !== 'string' || result.text.length > 12000) {
    throw new Error('Invalid Whisper response.');
  }
  return result.text;
}
