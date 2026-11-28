import * as dotenv from 'dotenv';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import * as airhornCommand from './commands/airhorn';
import * as bertcaseCommand from './commands/bertcase';
import * as progressCommand from './commands/progress';
import * as wellnessCommand from './commands/wellness';
import { recordActivity } from './progress/tracker';

dotenv.config();

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const commands = [airhornCommand.data, bertcaseCommand.data, progressCommand.data, wellnessCommand.data];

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
	console.log('✓ Registered /airhorn');
	console.log('✓ Registered /bertcase');
});

client.on('interactionCreate', async interaction => {
	if (!interaction.isChatInputCommand()) return;
	
	if (interaction.commandName === airhornCommand.data.name) {
		await airhornCommand.execute(interaction);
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
	const subcommand = interaction.options.getSubcommand(false) ?? '';
	recordActivity(interaction.guildId ?? 'dm', interaction.user.id, interaction.commandName, subcommand);
});

// Login with exponential backoff to handle Discord rate limits
const loginWithRetry = async (token: string | undefined, maxRetries = 5, baseDelay = 3000) => {
	if (!token) {
		console.error('[LOGIN] DISCORD_TOKEN is not set');
		process.exit(1);
	}
	
	const tokenPreview = token.slice(0, 10) + '...' + token.slice(-5);
	console.log(`[LOGIN] Token found (${token.length} chars): ${tokenPreview}`);
	
	for (let i = 0; i < maxRetries; i++) {
		try {
			console.log(`[LOGIN] Attempt ${i + 1}/${maxRetries}...`);
			await client.login(token);
			console.log('[LOGIN] Successfully connected to Discord');
			return;
		} catch (error: any) {
			const delay = baseDelay * Math.pow(2, i) + Math.random() * 1000;
			const errorMsg = error?.message || String(error);
			
			if (i < maxRetries - 1) {
				console.log(`[LOGIN] Attempt ${i + 1} failed: ${errorMsg}`);
				console.log(`[LOGIN] Retrying in ${Math.round(delay)}ms (${i + 2}/${maxRetries})...`);
				await new Promise(resolve => setTimeout(resolve, delay));
			} else {
				console.error(`[LOGIN] Max retries (${maxRetries}) exceeded. Final error: ${errorMsg}`);
				process.exit(1);
			}
		}
	}
};

const token = process.env.DISCORD_TOKEN;
console.log(`[STARTUP] Node env: ${process.env.NODE_ENV}`);
console.log(`[STARTUP] Token env var exists: ${token ? 'YES' : 'NO'}`);
loginWithRetry(token);
