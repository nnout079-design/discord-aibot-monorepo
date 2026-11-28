import { Client, GatewayIntentBits, Events, ChannelType, TextChannel } from "discord.js";
import Redis from "ioredis";
import pino from "pino";

const log = pino({ level: process.env.LOG_LEVEL ?? "info" });

const DISCORD_TOKEN = requireEnv("DISCORD_TOKEN");
const GUILD_ID = requireEnv("DISCORD_GUILD_ID");
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const LOUNGE_CHANNELS = (process.env.DISCORD_LOUNGE_CHANNELS ?? "lounge1,lounge2,lounge3,lounge4,lounge5,lounge6")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const INGEST_KEY = "ingest:raw";

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return v;
}

/** lounge3 -> bank 3. Falls back to bank 0 (catch-all) if the name doesn't match. */
function bankFromChannelName(name: string): number {
  const match = name.match(/(\d+)$/);
  return match ? parseInt(match[1], 10) : 0;
}

async function ensureLoungeChannels(client: Client, guildId: string) {
  const guild = await client.guilds.fetch(guildId);
  const existing = await guild.channels.fetch();
  const existingNames = new Set(
    [...existing.values()].filter((c) => c?.type === ChannelType.GuildText).map((c) => c!.name)
  );

  for (const name of LOUNGE_CHANNELS) {
    if (!existingNames.has(name)) {
      log.info({ channel: name }, "creating missing lounge channel");
      await guild.channels.create({ name, type: ChannelType.GuildText });
    }
  }
}

async function main() {
  const redis = new Redis(REDIS_URL);
  redis.on("error", (err) => log.error({ err }, "redis connection error"));

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  client.once(Events.ClientReady, async (c) => {
    log.info({ user: c.user.tag }, "scanner online");
    try {
      await ensureLoungeChannels(client, GUILD_ID);
    } catch (err) {
      log.error({ err }, "failed to verify/create lounge channels");
    }
  });

  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;
    if (message.channel.type !== ChannelType.GuildText) return;

    const channel = message.channel as TextChannel;
    if (!LOUNGE_CHANNELS.includes(channel.name)) return;

    const bank = bankFromChannelName(channel.name);
    const payload = {
      bank,
      channelId: channel.id,
      channelName: channel.name,
      messageId: message.id,
      authorId: message.author.id,
      authorName: message.author.username,
      content: message.content,
      timestamp: message.createdTimestamp,
    };

    try {
      await redis.lpush(INGEST_KEY, JSON.stringify(payload));
      log.debug({ bank, channel: channel.name }, "queued message for processing");
    } catch (err) {
      log.error({ err }, "failed to push message to redis");
    }
  });

  process.on("SIGINT", () => shutdown(client, redis));
  process.on("SIGTERM", () => shutdown(client, redis));

  await client.login(DISCORD_TOKEN);
}

async function shutdown(client: Client, redis: Redis) {
  log.info("shutting down scanner");
  await client.destroy();
  redis.disconnect();
  process.exit(0);
}

main().catch((err) => {
  log.fatal({ err }, "scanner crashed");
  process.exit(1);
});
