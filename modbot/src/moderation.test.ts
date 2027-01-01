import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moderationDisclosure, moderationFailureNotice, moderationProvider, moderateTranscript, validateModerationProvider } from './moderation-client';

function configure(key: string | undefined, provider: string | undefined = undefined): () => void {
  const previous = { key: process.env.OPENAI_API_KEY, provider: process.env.VOICE_MODERATION_PROVIDER };
  if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key;
  if (provider === undefined) delete process.env.VOICE_MODERATION_PROVIDER; else process.env.VOICE_MODERATION_PROVIDER = provider;
  return () => {
    if (previous.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous.key;
    if (previous.provider === undefined) delete process.env.VOICE_MODERATION_PROVIDER; else process.env.VOICE_MODERATION_PROVIDER = previous.provider;
  };
}

const signal = () => new AbortController().signal;
const response = (flagged: boolean, categories: Record<string, boolean>) => Response.json({ results: [{ flagged, categories }] });

test('local rules remain the default and never send transcripts externally', async t => {
  const restore = configure(undefined);
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network request'); });
  try {
    assert.equal(moderationProvider(), 'local');
    validateModerationProvider('local');
    assert.deepEqual(await moderateTranscript('hello everyone', signal(), 'local'), []);
    assert.deepEqual(await moderateTranscript('fuck', signal(), 'local'), ['language-medium']);
    process.env.OPENAI_API_KEY = 'test-key';
    assert.equal(moderationProvider(), 'local');
    assert.deepEqual(await moderateTranscript('hello everyone', signal(), 'local'), []);
    assert.equal(fetch.mock.callCount(), 0);
  } finally { restore(); }
});

test('OpenAI must be explicitly selected and requires a key before capture', async t => {
  const restore = configure(undefined, 'openai');
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network request'); });
  try {
    assert.equal(moderationProvider(), 'openai');
    assert.throws(() => validateModerationProvider('openai'), /OPENAI_API_KEY/);
    await assert.rejects(moderateTranscript('hello', signal(), 'openai'), /OPENAI_API_KEY/);
    assert.equal(fetch.mock.callCount(), 0);
    process.env.VOICE_MODERATION_PROVIDER = 'typo';
    assert.throws(() => moderationProvider(), /local or openai/);
  } finally { restore(); }
});

test('OpenAI receives only transcript text and combines flags with local rules', async t => {
  const restore = configure('test-key', 'openai');
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://api.openai.com/v1/moderations');
    assert.deepEqual(options.headers, { authorization: 'Bearer test-key', 'content-type': 'application/json' });
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body as string), { model: 'omni-moderation-latest', input: 'fuck' });
    assert.ok(options.signal);
    return response(true, { harassment: true, hate: false, 'harassment/threatening': true });
  });
  try {
    assert.deepEqual(await moderateTranscript('fuck', signal(), 'openai'), ['language-medium', 'openai-harassment', 'openai-harassment/threatening']);
  } finally { restore(); }
});

test('valid unflagged responses are distinct from provider errors', async t => {
  const restore = configure('test-key');
  let status = 200;
  t.mock.method(globalThis, 'fetch', async () => status === 200 ? response(false, { harassment: false }) : new Response('private provider error', { status }));
  try {
    assert.deepEqual(await moderateTranscript('hello', signal(), 'openai'), []);
    for (status of [401, 429, 500]) {
      await assert.rejects(moderateTranscript('private transcript', signal(), 'openai'), error => {
        assert.match((error as Error).message, /OpenAI moderation request failed/);
        assert.doesNotMatch((error as Error).message, /private/);
        return true;
      });
    }
  } finally { restore(); }
});

test('malformed, oversized, or unsafe category responses never count as safe', async t => {
  const restore = configure('test-key');
  let payload: unknown = {};
  let oversized = false;
  t.mock.method(globalThis, 'fetch', async () => oversized ? new Response('x'.repeat(65537)) : Response.json(payload));
  try {
    for (payload of [{}, { results: [] }, { results: [{ flagged: false, categories: {} }] },
      { results: [{ flagged: false, categories: { harassment: 'false' } }] },
      { results: [{ flagged: true, categories: { '@everyone': true } }] }]) {
      await assert.rejects(moderateTranscript('hello', signal(), 'openai'));
    }
    oversized = true;
    await assert.rejects(moderateTranscript('hello', signal(), 'openai'), /size limit/);
    oversized = false;
    payload = { results: [{ flagged: true, categories: { harassment: false } }] };
    assert.deepEqual(await moderateTranscript('hello', signal(), 'openai'), ['openai-flagged']);
  } finally { restore(); }
});

test('withdrawal aborts a pending OpenAI request without local-only fallback', async t => {
  const restore = configure('test-key');
  const abort = new AbortController();
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const pending = new Promise<Response>((_resolve, reject) => {
      options.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    abort.abort();
    return pending;
  });
  try {
    await assert.rejects(moderateTranscript('fuck', abort.signal, 'openai'), /request failed/);
  } finally { restore(); }
});

test('consent disclosures distinguish local processing from OpenAI transcript transfer', () => {
  const local = moderationDisclosure('local');
  const openai = moderationDisclosure('openai');
  assert.match(local, /not sent to OpenAI/);
  assert.match(local, /not a general-purpose toxicity or threat classifier/);
  assert.match(openai, /Transcripts are sent to OpenAI/);
  assert.match(openai, /retention policies apply/);
  assert.match(openai, /Audio stays on our Whisper service/);
  assert.match(moderationFailureNotice('openai'), /Voice review unavailable/);
  assert.match(moderationFailureNotice('openai'), /Do not interpret a missing alert as safe/);
  assert.match(moderationFailureNotice('local'), /No automatic action/);
});
