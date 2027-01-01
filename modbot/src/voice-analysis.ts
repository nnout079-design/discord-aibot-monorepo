import { EndBehaviorType, VoiceConnection, VoiceConnectionStatus, entersState, joinVoiceChannel } from '@discordjs/voice';
import { GuildMember, PermissionFlagsBits as P, TextChannel, VoiceChannel } from 'discord.js';
import { ensureWhisperReady, transcribeWithWhisper, whisperConfigured } from './whisper-client';
import { VoicePeakGuard, voicePeakThresholdDbfs } from './audio-safety';
import prism from 'prism-media';
import { ModerationProvider, moderateTranscript, moderationDisclosure, moderationFailureNotice, moderationProvider, validateModerationProvider } from './moderation-client';

interface Session {
  voice: VoiceChannel;
  alerts: TextChannel;
  notice: TextChannel;
  consent: Set<string>;
  connection?: VoiceConnection;
  pending: Map<string, () => void>;
  abort: AbortController;
  lastAlert: Map<string, number>;
  lastPeakWarning: Map<string, number>;
  provider: ModerationProvider;
  peakThresholdDbfs: number;
  lastFailureAlertAt: number;
  expires: ReturnType<typeof setTimeout>;
}

async function sendPeakWarning(
  s: Session,
  userId: string,
  level: { peakDbfs: number; rmsDbfs: number },
): Promise<void> {
  if (Date.now() - (s.lastPeakWarning.get(userId) ?? 0) < 60000) return;
  s.lastPeakWarning.set(userId, Date.now());
  if (!await privateAlerts(s.alerts, s.voice) || !ready(s)) return;
  await s.alerts.send({
    content: `Near-clipping voice audio detected from member ${userId} in <#${s.voice.id}> (peak ${level.peakDbfs.toFixed(1)} dBFS, RMS ${level.rmsDbfs.toFixed(1)} dBFS). This is a digital input-level warning, not calibrated loudness or hearing protection. Please ask the speaker to lower their source volume; no one is automatically muted.`,
    allowedMentions: { parse: [] },
  });
}
const sessions = new Map<string, Session>();
const MAX_BYTES = 48000 * 2 * 2 * 10;

export function allConsented(members: { id: string; bot: boolean }[], consent: Set<string>): boolean {
  const humans = members.filter(m => !m.bot);
  return humans.length > 0 && humans.every(m => consent.has(m.id));
}

function ready(s: Session): boolean {
  return sessions.get(s.voice.guild.id) === s && allConsented(
    [...s.voice.members.values()].map(m => ({ id: m.id, bot: m.user.bot })), s.consent,
  ) && [...s.voice.members.values()].every(m => m.user.bot || s.notice.permissionsFor(m).has([P.ViewChannel, P.ReadMessageHistory]));
}

export function wav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22); header.writeUInt32LE(48000, 24); header.writeUInt32LE(192000, 28);
  header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34); header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function privateAlerts(channel: TextChannel, voice: VoiceChannel): Promise<boolean> {
  await channel.guild.roles.fetch();
  for (const role of channel.guild.roles.cache.values()) {
    const permissions = channel.permissionsFor(role);
    if (permissions.has(P.ViewChannel) && !voice.permissionsFor(role).has(P.MuteMembers) && !permissions.has(P.ManageGuild)) return false;
  }
  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    if (overwrite.type !== 1) continue;
    const member = await channel.guild.members.fetch(overwrite.id);
    const permissions = channel.permissionsFor(member);
    if (!member.user.bot && permissions.has(P.ViewChannel) && !voice.permissionsFor(member).has(P.MuteMembers) && !permissions.has(P.ManageGuild)) return false;
  }
  return true;
}

function capture(s: Session, userId: string): void {
  if (!ready(s) || !s.consent.has(userId) || s.pending.has(userId) || s.pending.size >= 4) return;
  const stream = s.connection!.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 } });
  const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
  const peakGuard = new VoicePeakGuard(s.peakThresholdDbfs);
  const chunks: Buffer[] = [];
  let size = 0;
  let done = false;
  const abort = new AbortController();
  const parentAbort = () => abort.abort();
  s.abort.signal.addEventListener('abort', parentAbort, { once: true });
  const cancel = () => {
    abort.abort();
    chunks.length = 0;
    finish();
  };
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    s.abort.signal.removeEventListener('abort', parentAbort);
    stream.destroy(); decoder.destroy();
    s.pending.delete(userId);
  };
  const timer = setTimeout(() => { stream.unpipe(decoder); stream.destroy(); decoder.end(); }, 10000);
  timer.unref();
  s.pending.set(userId, cancel);
  stream.on('error', cancel);
  decoder.on('error', cancel);
  decoder.on('data', (chunk: Buffer) => {
    if (!ready(s)) { cancel(); return; }
    if (size + chunk.length > MAX_BYTES) { stream.unpipe(decoder); stream.destroy(); decoder.end(); return; }
    chunks.push(chunk); size += chunk.length;
    const level = peakGuard.inspect(chunk);
    if (level) void sendPeakWarning(s, userId, level).catch(() => {
      console.error('[modbot] Could not deliver voice peak safety warning.');
    });
  });
  decoder.on('end', () => {
    void (async () => {
      clearTimeout(timer);
      if (done || !ready(s) || !chunks.length || abort.signal.aborted) return;
      const audio = wav(Buffer.concat(chunks));
      chunks.length = 0;
      const transcript = await transcribeWithWhisper(audio, abort.signal);
      if (!ready(s) || abort.signal.aborted || !transcript.trim()) return;
      const categories = await moderateTranscript(transcript, abort.signal, s.provider);
      if (!categories.length || !ready(s) || abort.signal.aborted) return;
      if (Date.now() - (s.lastAlert.get(userId) ?? 0) < 60000) return;
      if (!await privateAlerts(s.alerts, s.voice) || !ready(s) || abort.signal.aborted) return;
      s.lastAlert.set(userId, Date.now());
      await s.alerts.send({ content: `Unverified AI voice alert: member ${userId} in <#${s.voice.id}>; categories: ${categories.join(', ')}. Human review required; speech recognition and context may be wrong. No automatic action taken.`, allowedMentions: { parse: [] } });
    })().catch(async () => {
      if (abort.signal.aborted || !ready(s)) return;
      console.error('[modbot] Voice review failed; no audio, transcript, key, or provider response logged.');
      if (Date.now() - s.lastFailureAlertAt < 60000) return;
      s.lastFailureAlertAt = Date.now();
      try {
        if (await privateAlerts(s.alerts, s.voice) && ready(s) && !abort.signal.aborted) {
          await s.alerts.send({ content: moderationFailureNotice(s.provider), allowedMentions: { parse: [] } });
        }
      } catch {
        console.error('[modbot] Could not deliver voice review availability alert.');
      }
    }).finally(finish);
  });
  stream.pipe(decoder);
}

export function setConsent(guildId: string, member: GuildMember, allow: boolean): ModerationProvider {
  const s = sessions.get(guildId);
  if (!s || member.voice.channelId !== s.voice.id) throw new Error('Join the announced voice analysis session first.');
  if (allow && !s.notice.permissionsFor(member).has([P.ViewChannel, P.ReadMessageHistory])) throw new Error('You must be able to read the session privacy notice before consenting.');
  if (allow) s.consent.add(member.id);
  else {
    s.consent.delete(member.id);
    for (const cancel of s.pending.values()) cancel();
  }
  return s.provider;
}

export function stopAnalysis(guildId: string): void {
  const s = sessions.get(guildId);
  if (!s) return;
  sessions.delete(guildId);
  clearTimeout(s.expires);
  s.abort.abort();
  for (const cancel of s.pending.values()) cancel();
  s.connection?.destroy();
  s.consent.clear(); s.lastAlert.clear(); s.lastPeakWarning.clear();
  void s.notice.send({ content: 'AI voice/video-call audio analysis stopped. Session consent has been cleared.', allowedMentions: { parse: [] } }).catch(() => {});
}

export async function startAnalysis(voice: VoiceChannel, notice: TextChannel, alerts: TextChannel): Promise<void> {
  if (process.env.VOICE_ANALYSIS_ENABLED !== 'true' || !whisperConfigured()) throw new Error('Set VOICE_ANALYSIS_ENABLED=true, WHISPER_URL, and WHISPER_API_TOKEN for self-hosted voice analysis.');
  const peakThresholdDbfs = voicePeakThresholdDbfs();
  const provider = moderationProvider();
  validateModerationProvider(provider);
  if (sessions.has(voice.guild.id)) throw new Error('Stop the existing analysis session first.');
  if (notice.id === alerts.id || !await privateAlerts(alerts, voice)) throw new Error('Alerts must be in a separate private moderator-only channel.');
  const bot = await voice.guild.members.fetchMe();
  if (bot.voice.channelId) throw new Error('Bot is already connected to voice.');
  if (!voice.permissionsFor(bot).has([P.ViewChannel, P.Connect]) || !notice.permissionsFor(bot).has([P.ViewChannel, P.SendMessages]) || !alerts.permissionsFor(bot).has([P.ViewChannel, P.SendMessages])) throw new Error('Bot lacks voice or text channel access.');
  for (const role of voice.guild.roles.cache.values()) {
    if (voice.permissionsFor(role).has([P.ViewChannel, P.Connect]) && !notice.permissionsFor(role).has([P.ViewChannel, P.ReadMessageHistory])) throw new Error('Notice channel must be readable by every role that can join voice.');
  }
  for (const member of voice.members.values()) {
    if (!member.user.bot && !notice.permissionsFor(member).has([P.ViewChannel, P.ReadMessageHistory])) throw new Error('All participants must be able to read the notice.');
  }
  await ensureWhisperReady();
  await notice.send({ content: `Self-hosted Whisper audio moderation requested for the voice/video call in <#${voice.id}> for up to one hour. Audio capture is PAUSED until every human participant explicitly uses /event consent allow:true. This includes speech during video calls, but only audio is captured and analyzed; video and screen-share frames are never captured or reviewed. Audio goes to our authenticated Whisper service on Fly for transcription. ${moderationDisclosure(provider)} This bot does not save or post audio/transcripts; moderators receive category-only alerts plus near-clipping digital-level warnings. These warnings are not calibrated loudness or hearing protection and do not mute anyone. Provider failures are reported as unavailable reviews, never safe verdicts. New arrivals pause capture. Withdraw with /event consent allow:false; already submitted processing cannot be recalled. AI never mutes, kicks, or bans.`, allowedMentions: { parse: [] } });
  const s: Session = { voice, alerts, notice, provider, peakThresholdDbfs, consent: new Set(), pending: new Map(), abort: new AbortController(), lastAlert: new Map(), lastPeakWarning: new Map(), lastFailureAlertAt: 0, expires: setTimeout(() => stopAnalysis(voice.guild.id), 3600000) };
  s.expires.unref();
  sessions.set(voice.guild.id, s);
  try {
    s.connection = joinVoiceChannel({ guildId: voice.guild.id, channelId: voice.id, adapterCreator: voice.guild.voiceAdapterCreator, selfDeaf: false, selfMute: true, group: 'modbot-analysis' });
    s.connection.on('error', () => stopAnalysis(voice.guild.id));
    s.connection.on(VoiceConnectionStatus.Disconnected, () => stopAnalysis(voice.guild.id));
    s.connection.receiver.speaking.on('start', userId => capture(s, userId));
    await entersState(s.connection, VoiceConnectionStatus.Ready, 15000);
  } catch {
    stopAnalysis(voice.guild.id);
    throw new Error('Could not establish voice reception. Check voice permissions and runtime encryption support.');
  }
}

export function voiceMembershipChanged(guildId: string, userId: string, oldChannel: string | null, newChannel: string | null): void {
  const s = sessions.get(guildId);
  if (!s || oldChannel === newChannel) return;
  if (oldChannel === s.voice.id || newChannel === s.voice.id) {
    s.consent.delete(userId);
    for (const cancel of s.pending.values()) cancel();
    if (userId === s.voice.client.user?.id && newChannel !== s.voice.id) stopAnalysis(guildId);
  }
}
