import * as dotenv from "dotenv";
import { Client, GatewayIntentBits } from "discord.js";
import http from "node:http";
import * as listenCommand from "./commands/listen";
import * as bertcaseCommand from "./commands/bertcase";
import * as progressCommand from "./commands/progress";
import * as wellnessCommand from "./commands/wellness";
import { recordActivity } from "./progress/tracker";
dotenv.config();

const healthPort = Number(process.env.PORT ?? 3000);
http
  .createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
  })
  .listen(healthPort, () => console.log(`Health endpoint on port ${healthPort}`));

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const commands = [listenCommand.data, bertcaseCommand.data, progressCommand.data, wellnessCommand.data];
const LOUNGE_GUILD_ID = process.env.LOUNGE_GUILD_ID;
client.once("ready", async () => {
  console.log("✓ Bot ready");
  await Promise.all(commands.map((command) => client.application?.commands.create(command)));
  if (LOUNGE_GUILD_ID) {
    try {
      await Promise.all(commands.map((command) => client.application?.commands.create(command, LOUNGE_GUILD_ID)));
    } catch (error) {
      console.error(`Guild command registration skipped for ${LOUNGE_GUILD_ID}:`, error);
    }
  }
  console.log("✓ Registered /listen");
  console.log("✓ Registered /bertcase");
});
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === listenCommand.data.name) {
    await listenCommand.execute(interaction);
  }
  if (interaction.commandName === bertcaseCommand.data.name) {
    await bertcaseCommand.execute(interaction);
  }
  if (interaction.commandName === progressCommand.data.name) {
    await progressCommand.execute(interaction);
  }
  if (interaction.commandName === wellnessCommand.data.name) {
    await wellnessCommand.execute(interaction);
  }
  const subcommand = interaction.options.getSubcommand(false) ?? "";
  recordActivity(interaction.guildId ?? "dm", interaction.user.id, interaction.commandName, subcommand);
});
client.login(process.env.DISCORD_TOKEN);
