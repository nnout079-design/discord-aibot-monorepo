import {
  EndBehaviorType,
  VoiceConnection,
  VoiceReceiver,
  joinVoiceChannel,
  getVoiceConnection,
} from "@discordjs/voice";
import { VoiceBasedChannel, TextChannel } from "discord.js";
import prism from "prism-media";
import { transcribeAudio } from "./whisper";
import { classifyAudioEvents } from "./audio-events-client";
import { handleVehicleDetection } from "./vehicle-callback";
import { ingestConversationMessage } from "./conversation-graph-client";
import { recordVoiceContactCallouts } from "../gaming/friend-foe";
import { recordDiagnostic } from "../gaming/diagnostics";
import { recordAudioObservations, recordWorldObservation } from "../gaming/world-model";

const activeConnections = new Map<string, VoiceConnection>();
const activeUsers = new Set<string>();
const MAX_TRANSCRIPTION_CLIP_MS = 20_000;
const MAX_TRANSCRIPTION_CLIP_BYTES = 48_000 * 2 * 2 * (MAX_TRANSCRIPTION_CLIP_MS / 1000);

function pcmToWav(pcm: Buffer, sampleRate = 48000, channels = 2): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function subscribeToSpeaker(
  receiver: VoiceReceiver,
  userId: string,
  voiceChannel: VoiceBasedChannel,
  textChannel: TextChannel
): void {
  if (activeUsers.has(userId)) return;
  activeUsers.add(userId);

  const opusStream = receiver.subscribe(userId, {
    end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 },
  });
  const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let finished = false;
  let maxClipTimer: NodeJS.Timeout;
  const cleanup = (): boolean => {
    if (finished) return false;
    finished = true;
    clearTimeout(maxClipTimer);
    activeUsers.delete(userId);
    return true;
  };
  maxClipTimer = setTimeout(() => {
    opusStream.destroy();
    decoder.end();
  }, MAX_TRANSCRIPTION_CLIP_MS);
  maxClipTimer.unref();
  opusStream.pipe(decoder);
  decoder.on("data", (chunk: Buffer) => {
    if (totalBytes + chunk.length > MAX_TRANSCRIPTION_CLIP_BYTES) {
      opusStream.destroy();
      decoder.end();
      return;
    }
    chunks.push(chunk);
    totalBytes += chunk.length;
  });
  opusStream.on("error", (error) => {
    if (!cleanup()) return;
    decoder.destroy();
    console.error("Discord voice audio stream failed:", error);
  });
  decoder.on("error", (error) => {
    if (!cleanup()) return;
    opusStream.destroy();
    console.error("Discord voice audio decoder failed:", error);
  });
  decoder.on("end", async () => {
    if (!cleanup()) return;
    if (chunks.length === 0) return;
    const wav = pcmToWav(Buffer.concat(chunks));
    const startedAt = Date.now();
    const [transcriptResult, vehicleResult] = await Promise.allSettled([transcribeAudio(wav), classifyAudioEvents(wav)]);
    if (transcriptResult.status === "fulfilled" && transcriptResult.value.text.trim()) {
      const { text, language, confidence } = transcriptResult.value;
      const reports = recordVoiceContactCallouts({
        guildId: voiceChannel.guild.id,
        channelId: voiceChannel.id,
        speakerId: userId,
        transcript: text,
      });
      for (const report of reports) {
        recordWorldObservation({
          guildId: report.guildId,
          channelId: report.channelId,
          game: "unknown",
          source: "voice",
          kind: "contact-callout",
          label: report.target,
          confidence: confidence ?? 0.55,
          affiliation: report.affiliation,
        });
      }
      void ingestConversationMessage({
        id: `voice:${voiceChannel.guild.id}:${userId}:${Date.now()}`,
        guildId: voiceChannel.guild.id,
        channelId: voiceChannel.id,
        authorId: userId,
        content: text,
        timestamp: Date.now(),
        source: "voice",
      });
      for (const report of reports) {
        recordDiagnostic({
          guildId: report.guildId,
          channelId: report.channelId,
          game: "unknown",
          source: "audio",
          stage: "audio",
          outcome: confidence !== undefined && confidence < 0.7 ? "degraded" : "ok",
          latencyMs: Date.now() - startedAt,
          confidence,
          event: `voice callout: ${report.affiliation} ${report.target}`,
          detail: `Whisper ${language} transcript; confidence is a rough, uncalibrated estimate. Callout is not independently verified.`,
        });
      }
      const calloutSummary = reports.length
        ? `\nUnverified contact cue${reports.length === 1 ? "" : "s"}: ${reports
            .map((report) => `${report.affiliation} — ${report.target}`)
            .join("; ")}. Verify in game.`
        : "";
      await textChannel.send({
        content: `Whisper transcript <@${userId}>: ${text}${calloutSummary}`,
        allowedMentions: { parse: [] },
      });
    } else if (transcriptResult.status === "rejected") {
      console.error("Whisper transcription failed:", transcriptResult.reason);
      recordDiagnostic({
        guildId: voiceChannel.guild.id,
        channelId: voiceChannel.id,
        game: "unknown",
        source: "audio",
        stage: "audio",
        outcome: "failed",
        latencyMs: Date.now() - startedAt,
        detail: "Whisper transcription request failed.",
      });
    } else {
      recordDiagnostic({
        guildId: voiceChannel.guild.id,
        channelId: voiceChannel.id,
        game: "unknown",
        source: "audio",
        stage: "audio",
        outcome: "degraded",
        latencyMs: Date.now() - startedAt,
        detail: "Whisper returned an empty transcript.",
      });
    }
    if (vehicleResult.status === "fulfilled" && vehicleResult.value) {
      recordAudioObservations({
        guildId: voiceChannel.guild.id,
        channelId: voiceChannel.id,
        game: "unknown",
        detections: vehicleResult.value.detections,
        threshold: vehicleResult.value.threshold,
      });
    }
    if (vehicleResult.status === "fulfilled" && vehicleResult.value?.isVehicle) {
      await handleVehicleDetection({
        guildId: textChannel.guild.id,
        channelId: textChannel.id,
        graphChannelId: voiceChannel.id,
        source: "voice",
        userId,
        result: vehicleResult.value,
      });
    } else if (vehicleResult.status === "rejected") {
      console.error("Vehicle noise detection failed:", vehicleResult.reason);
    }
  });
}

export function startVoiceTranscription(channel: VoiceBasedChannel, textChannel: TextChannel): void {
  const existing = activeConnections.get(channel.guild.id);
  if (existing?.joinConfig.channelId === channel.id) return;
  existing?.destroy();
  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: channel.guild.id,
    adapterCreator: channel.guild.voiceAdapterCreator,
  });
  activeConnections.set(channel.guild.id, connection);
  connection.receiver.speaking.on("start", (userId) =>
    subscribeToSpeaker(connection.receiver, userId, channel, textChannel)
  );
}

export function stopVoiceTranscription(guildId: string): void {
  const connection = activeConnections.get(guildId) ?? getVoiceConnection(guildId);
  connection?.destroy();
  activeConnections.delete(guildId);
}

export function getVoiceTranscriptionStatus(): {
  configured: boolean;
  model: string;
  activeGuilds: number;
  segmentation: string;
} {
  return {
    configured: Boolean(process.env.OPENAI_API_KEY),
    model: "whisper-1",
    activeGuilds: activeConnections.size,
    segmentation: "Discord speaking activity plus 1-second silence; 20-second utterance cap",
  };
}
