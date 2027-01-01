import * as dotenv from 'dotenv';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import * as askCommand from './commands/reasoning/ask';
import * as bertcaseCommand from './commands/bertcase';
import * as streamCommand from './commands/streaming/stream';
import * as gameCommand from './commands/gaming/game';
import * as opsCommand from './commands/gaming/ops';
import * as apiCommand from './commands/gaming/api';
import * as repoCommand from './commands/repo';
import * as mapSimCommand from './commands/gaming/map-sim';
import * as vehicleCommand from './commands/gaming/vehicle';
import * as progressCommand from './commands/progress';
import * as wellnessCommand from './commands/wellness';
import { recordActivity } from './progress/tracker';
import { attachGameReactionClient, startCompanionServer } from './streaming/companion-server';
import { attachVehicleCallbackClient } from './streaming/vehicle-callback';
import { ingestDiscordMessage, isConversationSourceEnabled, redactConversationMessage } from './streaming/conversation-graph-client';
dotenv.config();
const conversationMemoryEnabled = Boolean(
	isConversationSourceEnabled("text") &&
	(process.env.CONVERSATION_GRAPH_CHANNEL_IDS ?? "").split(",").some(channelId => channelId.trim()),
);
const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates];
if (conversationMemoryEnabled) {
	intents.push(GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent);
}
const client = new Client({
	intents,
});
client.on(Events.Error, error => {
	console.error('Discord client error; companion HTTP endpoints remain available:', error);
});

const commands = [askCommand.data, bertcaseCommand.data, streamCommand.data, gameCommand.data, opsCommand.data, apiCommand.data, repoCommand.data, mapSimCommand.data, vehicleCommand.data, progressCommand.data, wellnessCommand.data];
attachGameReactionClient(client);
attachVehicleCallbackClient(client);
startCompanionServer();

client.once(Events.ClientReady, async () => {
const LOUNGE_GUILD_ID = process.env.LOUNGE_GUILD_ID;
	console.log('✓ Bot ready');
	await Promise.all(commands.map(command => client.application?.commands.create(command)));
	if (LOUNGE_GUILD_ID) {
		try {
			await Promise.all(commands.map(command => client.application?.commands.create(command, LOUNGE_GUILD_ID)));
		} catch (error) {
			console.error(`Guild command registration skipped for ${LOUNGE_GUILD_ID}:`, error);
		}
	}
	console.log('✓ Registered /reason');
	console.log('✓ Registered /bertcase');
	console.log('✓ Registered /stream and /game');
});

client.on('interactionCreate', async interaction => {
	if (!interaction.isChatInputCommand()) {
		return;
	}

	if (interaction.commandName === askCommand.data.name) await askCommand.execute(interaction);
	if (interaction.commandName === bertcaseCommand.data.name) await bertcaseCommand.execute(interaction);
	if (interaction.commandName === streamCommand.data.name) await streamCommand.execute(interaction);
	if (interaction.commandName === gameCommand.data.name) await gameCommand.execute(interaction);
	if (interaction.commandName === opsCommand.data.name) await opsCommand.execute(interaction);
	if (interaction.commandName === apiCommand.data.name) await apiCommand.execute(interaction);
	if (interaction.commandName === repoCommand.data.name) await repoCommand.execute(interaction);
	if (interaction.commandName === mapSimCommand.data.name) await mapSimCommand.execute(interaction);
	if (interaction.commandName === vehicleCommand.data.name) await vehicleCommand.execute(interaction);
	if (interaction.commandName === progressCommand.data.name) await progressCommand.execute(interaction);
	if (interaction.commandName === wellnessCommand.data.name) await wellnessCommand.execute(interaction);
	const subcommand = interaction.options.getSubcommand(false) ?? '';
	recordActivity(interaction.guildId ?? 'dm', interaction.user.id, interaction.commandName, subcommand);
});

if (conversationMemoryEnabled) {
	client.on(Events.MessageCreate, ingestDiscordMessage);
	client.on(Events.MessageDelete, message => {
		void redactConversationMessage(message.id, message.channelId);
	});
}

const discordToken = process.env.DISCORD_BOT_TOKEN ?? process.env.DISCORD_TOKEN;
if (!discordToken) {
	console.error('DISCORD_BOT_TOKEN or DISCORD_TOKEN is not configured; Discord bot features are unavailable.');
} else {
	void client.login(discordToken).catch(error => {
		console.error('Discord login failed; bot features are unavailable while companion HTTP endpoints remain active:', error);
	});
}
