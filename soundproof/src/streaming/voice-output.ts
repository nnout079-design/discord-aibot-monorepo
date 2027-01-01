import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  StreamType,
  VoiceConnectionStatus,
} from "@discordjs/voice";
import { VoiceBasedChannel } from "discord.js";
import OpenAI from "openai";
import { Readable } from "node:stream";
import { apiOptimizer } from "./api-optimizer";

const MAX_SPOKEN_CHARACTERS = 900;

export async function speakInVoiceChannel(channel: VoiceBasedChannel, text: string): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not configured for speech synthesis.");
  const input = text
    .replace(/<@!?\d+>/g, "player")
    .replace(/https?:\/\/\S+/g, "link")
    .slice(0, MAX_SPOKEN_CHARACTERS);
  if (!input.trim()) throw new Error("There is no situation brief text to speak.");

  const client = new OpenAI({ apiKey, timeout: 30_000, maxRetries: 0 });
  const audio = await apiOptimizer.execute({
    provider: "openai", scope: channel.guild.id, key: "voice-output", priority: "live", timeoutMs: 30000,
    run: async signal => {
      const response = await client.audio.speech.create({
        model: "gpt-4o-mini-tts",
        voice: "alloy",
        input,
        response_format: "opus",
      }, { signal });
      return Buffer.from(await response.arrayBuffer());
    },
  });
  const resource = createAudioResource(Readable.from([audio]), {
    inputType: StreamType.OggOpus,
  });

  let connection = getVoiceConnection(channel.guild.id);
  const ownsConnection = !connection;
  if (!connection) {
    connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
    });
  } else if (connection.joinConfig.channelId !== channel.id) {
    throw new Error("The bot is already connected to a different voice channel in this server.");
  }

  const player = createAudioPlayer();
  let subscription: ReturnType<typeof connection.subscribe> | undefined;
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
    subscription = connection.subscribe(player);
    player.play(resource);
    await entersState(player, AudioPlayerStatus.Playing, 15_000);
    await entersState(player, AudioPlayerStatus.Idle, 60_000);
  } finally {
    player.stop();
    subscription?.unsubscribe();
    if (ownsConnection) connection.destroy();
  }
}
