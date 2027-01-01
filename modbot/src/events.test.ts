import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, Events, GuildMember, PermissionFlagsBits as P, TextChannel, VoiceChannel } from 'discord.js';
import { canModerate, configuredGuildIds, registerEvents } from './events';
import { allConsented, privateAlerts, setConsent, startAnalysis, stopAnalysis, wav } from './voice-analysis';
import { transcribeWithWhisper, whisperConfigured } from './whisper-client';

function member(id: string, rank: number, ownerId = 'owner', bot = false): GuildMember {
  return { id, guild: { ownerId }, user: { bot }, roles: { highest: { rank, comparePositionTo: (other: { rank: number }) => rank - other.rank } } } as unknown as GuildMember;
}

test('multi-guild configuration deduplicates IDs and preserves single-guild fallback', () => {
  const previous = { single: process.env.GUILD_ID, multiple: process.env.GUILD_IDS };
  try {
    process.env.GUILD_ID = 'legacy';
    process.env.GUILD_IDS = ' a, b, a, ';
    assert.deepEqual(configuredGuildIds(), ['a', 'b']);
    process.env.GUILD_IDS = ' ';
    assert.deepEqual(configuredGuildIds(), ['legacy']);
    delete process.env.GUILD_ID;
    assert.deepEqual(configuredGuildIds(), []);
  } finally {
    if (previous.single === undefined) delete process.env.GUILD_ID;
    else process.env.GUILD_ID = previous.single;
    if (previous.multiple === undefined) delete process.env.GUILD_IDS;
    else process.env.GUILD_IDS = previous.multiple;
  }
});

test('voice actions require both actor and bot to outrank target', () => {
  assert.equal(canModerate(member('mod', 4), member('user', 2), member('bot', 5)), true);
  assert.equal(canModerate(member('mod', 2), member('user', 2), member('bot', 5)), false);
  assert.equal(canModerate(member('mod', 4), member('user', 2), member('bot', 2)), false);
});

test('owner, self, and bots are protected targets', () => {
  const actor = member('mod', 5);
  const bot = member('bot', 9);
  assert.equal(canModerate(actor, member('owner', 1), bot), false);
  assert.equal(canModerate(actor, actor, bot), false);
  assert.equal(canModerate(actor, member('other-bot', 1, 'owner', true), bot), false);
});

test('guild owner can moderate higher-ranked humans only if bot can', () => {
  assert.equal(canModerate(member('owner', 1), member('user', 3), member('bot', 4)), true);
  assert.equal(canModerate(member('owner', 1), member('user', 3), member('bot', 2)), false);
});

test('audio requires every current human to opt in, not just speaker', () => {
  const people = [{ id: 'a', bot: false }, { id: 'b', bot: false }, { id: 'bot', bot: true }];
  assert.equal(allConsented(people, new Set(['a'])), false);
  assert.equal(allConsented(people, new Set(['a', 'b'])), true);
  assert.equal(allConsented([...people, { id: 'new', bot: false }], new Set(['a', 'b'])), false);
});

test('empty or bot-only channels do not enable capture', () => {
  assert.equal(allConsented([], new Set()), false);
  assert.equal(allConsented([{ id: 'bot', bot: true }], new Set()), false);
});

test('guild command setup requires confirmation before any resource creation', async () => {
  const callbacks = new Map<string, (interaction: unknown) => Promise<void>>();
  const client = {
    once: () => {},
    on: (event: string, callback: (interaction: unknown) => Promise<void>) => callbacks.set(event, callback),
  } as unknown as Client;
  registerEvents(client);
  let reply = '';
  let creations = 0;
  const guildId = process.env.GUILD_ID;
  process.env.GUILD_ID = 'test';
  const actor = { permissions: { has: () => true } };
  const guild = { members: { fetch: async () => actor, fetchMe: async () => actor }, roles: { create: async () => { creations++; } } };
  const interaction = {
    isChatInputCommand: () => true, commandName: 'event', guildId: 'test', guild,
    user: { id: 'mod' }, inCachedGuild: () => true,
    deferReply: async () => {}, editReply: async (text: string) => { reply = text; },
    options: { getSubcommand: () => 'setup', getBoolean: () => false },
  };
  try {
    await callbacks.get(Events.InteractionCreate)!(interaction);
    assert.match(reply, /No changes made/);
    assert.equal(creations, 0);
    actor.permissions.has = () => false;
    interaction.options.getBoolean = () => true;
    await callbacks.get(Events.InteractionCreate)!(interaction);
    assert.match(reply, /Manage Server is required/);
    assert.equal(creations, 0);
  } finally {
    if (guildId === undefined) delete process.env.GUILD_ID;
    else process.env.GUILD_ID = guildId;
  }
});

test('consent cannot be set outside an active session', () => {
  assert.throws(() => setConsent('absent', member('a', 1), true), /Join the announced/);
  assert.doesNotThrow(() => stopAnalysis('absent'));
});

test('external analysis is off by default', async () => {
  const previous = process.env.VOICE_ANALYSIS_ENABLED;
  process.env.VOICE_ANALYSIS_ENABLED = 'false';
  try {
    await assert.rejects(startAnalysis(null as never, null as never, null as never), /VOICE_ANALYSIS_ENABLED/);
  } finally {
    if (previous === undefined) delete process.env.VOICE_ANALYSIS_ENABLED;
    else process.env.VOICE_ANALYSIS_ENABLED = previous;
  }
});

test('private alerts recognize channel-scoped voice moderators and reject public access', async () => {
  const everyone = { id: 'everyone' };
  const mod = { id: 'mod' };
  let publicAccess = false;
  let memberAccess = false;
  const overwrites = new Map();
  const channel = {
    guild: {
      roles: { fetch: async () => {}, cache: new Map([[everyone.id, everyone], [mod.id, mod]]) },
      members: { fetch: async () => ({ id: 'viewer', user: { bot: false } }) },
    },
    permissionOverwrites: { cache: overwrites },
    permissionsFor: (subject: { id: string }) => ({ has: (permission: bigint) => permission === P.ViewChannel && (subject.id === 'mod' || publicAccess || memberAccess && subject.id === 'viewer') }),
  } as unknown as TextChannel;
  const voice = { permissionsFor: (subject: { id: string }) => ({ has: (permission: bigint) => permission === P.MuteMembers && subject.id === 'mod' }) } as unknown as VoiceChannel;
  assert.equal(await privateAlerts(channel, voice), true);
  publicAccess = true;
  assert.equal(await privateAlerts(channel, voice), false);
  publicAccess = false;
  memberAccess = true;
  overwrites.set('viewer', { id: 'viewer', type: 1 });
  assert.equal(await privateAlerts(channel, voice), false);
});

test('self-hosted Whisper uses authenticated bounded requests, without an OpenAI key', async t => {
  const previous = { url: process.env.WHISPER_URL, token: process.env.WHISPER_API_TOKEN, openai: process.env.OPENAI_API_KEY };
  process.env.WHISPER_URL = 'http://whisper.internal:8201';
  process.env.WHISPER_API_TOKEN = 'test-token';
  delete process.env.OPENAI_API_KEY;
  let mode = 'ok';
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.href, 'http://whisper.internal:8201/transcribe');
    assert.equal((options.headers as Record<string, string>).authorization, 'Bearer test-token');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body as string), { audio_base64: 'AQID' });
    if (mode === 'failure') return new Response('private error', { status: 503 });
    if (mode === 'large') return new Response('x'.repeat(65537));
    if (mode === 'invalid') return Response.json({ text: 123 });
    return Response.json({ text: 'hello' });
  });
  try {
    assert.equal(whisperConfigured(), true);
    const audio = Buffer.from([1, 2, 3]);
    const signal = new AbortController().signal;
    assert.equal(await transcribeWithWhisper(audio, signal), 'hello');
    mode = 'failure';
    await assert.rejects(transcribeWithWhisper(audio, signal), /Whisper request failed/);
    mode = 'large';
    await assert.rejects(transcribeWithWhisper(audio, signal), /size limit/);
    mode = 'invalid';
    await assert.rejects(transcribeWithWhisper(audio, signal), /Invalid Whisper response/);
    process.env.WHISPER_URL = 'http://user:password@whisper.internal:8201';
    await assert.rejects(transcribeWithWhisper(audio, signal), /without credentials/);
    delete process.env.WHISPER_API_TOKEN;
    assert.equal(whisperConfigured(), false);
    await assert.rejects(transcribeWithWhisper(audio, signal), /WHISPER_API_TOKEN/);
  } finally {
    if (previous.url === undefined) delete process.env.WHISPER_URL; else process.env.WHISPER_URL = previous.url;
    if (previous.token === undefined) delete process.env.WHISPER_API_TOKEN; else process.env.WHISPER_API_TOKEN = previous.token;
    if (previous.openai === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous.openai;
  }
});

test('PCM is wrapped as stereo 48kHz WAV entirely in memory', () => {
  const pcm = Buffer.from([1, 2, 3, 4]);
  const result = wav(pcm);
  assert.equal(result.toString('ascii', 0, 4), 'RIFF');
  assert.equal(result.readUInt32LE(4), 40);
  assert.equal(result.readUInt16LE(22), 2);
  assert.equal(result.readUInt32LE(24), 48000);
  assert.equal(result.readUInt32LE(40), pcm.length);
  assert.deepEqual(result.subarray(44), pcm);
});
