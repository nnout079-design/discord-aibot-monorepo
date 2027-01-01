# Phase A: Add Slash Commands to All 5 Bots
**Time: 2-3 hours | Difficulty: Medium | Payoff: High (visible improvements)**

---

## 📋 Overview

Replace message-based command detection with modern Discord slash commands.

**Current:** Users type "solve x^2 + 5x + 6" → Bot responds  
**Future:** Users type `/solve equation:x^2 + 5x + 6` → Bot responds

**Benefits:**
- Better user experience (autocomplete, native Discord UI)
- Easier to discover commands
- Type-safe (Discord validates inputs)
- Less spam/abuse potential

---

## 🎯 Implementation Steps

### Step 1: Install Discord.js Slash Command Builder

For each bot, add to package.json:

```powershell
cd F:\discord-aibot-monorepo\soundproof
npm install discord.js@latest
npm install dotenv
npm install ts-node typescript
```

Already installed? Verify:
```powershell
npm list discord.js
```

### Step 2: Create Commands Directory Structure

```powershell
# Create directories in each bot
mkdir src\commands
mkdir src\commands\reasoning
mkdir src\commands\utility
mkdir src\utils
```

### Step 3: Create Command Files

**soundproof/src/commands/reasoning/solve.ts:**
```typescript
import { SlashCommandBuilder } from 'discord.js';
import { HybridReasoner } from '../../reasoning/reasoning';

const reasoner = new HybridReasoner();

export const data = new SlashCommandBuilder()
  .setName('solve')
  .setDescription('Solve a mathematical equation')
  .addStringOption(option =>
    option
      .setName('equation')
      .setDescription('The equation to solve (e.g., x^2 + 5x + 6 = 0)')
      .setRequired(true)
  );

export async function execute(interaction) {
  try {
    await interaction.deferReply();
    
    const equation = interaction.options.getString('equation');
    const result = await reasoner.reason(equation);
    
    const embed = {
      color: result.verified ? 0x00ff00 : 0xffff00,
      title: '✅ Solution',
      fields: [
        {
          name: 'Equation',
          value: equation,
          inline: false
        },
        {
          name: 'Answer',
          value: result.answer,
          inline: false
        },
        {
          name: 'Type',
          value: result.type,
          inline: true
        },
        {
          name: 'Confidence',
          value: `${(result.confidence * 100).toFixed(0)}%`,
          inline: true
        }
      ],
      timestamp: new Date()
    };
    
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Solve command error:', error);
    await interaction.editReply('❌ Error solving equation');
  }
}
```

**soundproof/src/commands/reasoning/check.ts:**
```typescript
import { SlashCommandBuilder } from 'discord.js';
import { HybridReasoner } from '../../reasoning/reasoning';

const reasoner = new HybridReasoner();

export const data = new SlashCommandBuilder()
  .setName('check')
  .setDescription('Check set membership or logic')
  .addStringOption(option =>
    option
      .setName('query')
      .setDescription('Check query (e.g., "Is a whale a mammal?")')
      .setRequired(true)
  );

export async function execute(interaction) {
  try {
    await interaction.deferReply();
    
    const query = interaction.options.getString('query');
    const result = await reasoner.reason(query);
    
    const embed = {
      color: result.verified ? 0x00ff00 : 0xffff00,
      title: '✅ Result',
      fields: [
        { name: 'Query', value: query, inline: false },
        { name: 'Answer', value: result.answer, inline: false },
        { name: 'Type', value: result.type, inline: true },
        { name: 'Confidence', value: `${(result.confidence * 100).toFixed(0)}%`, inline: true }
      ],
      timestamp: new Date()
    };
    
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Check command error:', error);
    await interaction.editReply('❌ Error checking query');
  }
}
```

**soundproof/src/commands/utility/ping.ts:**
```typescript
import { SlashCommandBuilder } from 'discord.js';

export const data = new SlashCommandBuilder()
  .setName('ping')
  .setDescription('Check bot latency');

export async function execute(interaction) {
  const latency = interaction.client.ws.ping;
  await interaction.reply(`🏓 Pong! Latency: ${latency}ms`);
}
```

### Step 4: Create Command Loader

**soundproof/src/utils/commandLoader.ts:**
```typescript
import { Collection, REST, Routes } from 'discord.js';
import fs from 'fs';
import path from 'path';

export async function loadCommands(client) {
  const commands = new Collection();
  const commandsPath = path.join(__dirname, '..', 'commands');
  
  const commandFiles = fs
    .readdirSync(commandsPath, { recursive: true })
    .filter((file: string) => file.endsWith('.ts'));
  
  for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file as string);
    // For ts-node, require directly; for compiled JS, adjust accordingly
    const command = await import(filePath);
    if ('data' in command && 'execute' in command) {
      commands.set(command.data.name, command);
      console.log(`✓ Loaded command: ${command.data.name}`);
    }
  }
  
  return commands;
}

export async function registerCommands(token, clientId, guildId = null) {
  const rest = new REST({ version: '10' }).setToken(token);
  
  const commandsPath = path.join(__dirname, '..', 'commands');
  const commandFiles = fs
    .readdirSync(commandsPath, { recursive: true })
    .filter((file: string) => file.endsWith('.ts'));
  
  const commands = [];
  for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file as string);
    const command = await import(filePath);
    if ('data' in command) {
      commands.push(command.data.toJSON());
    }
  }
  
  try {
    console.log(`Registering ${commands.length} commands...`);
    
    if (guildId) {
      // Register for specific guild (instant, for testing)
      await rest.put(
        Routes.applicationGuildCommands(clientId, guildId),
        { body: commands }
      );
      console.log(`✓ Registered commands for guild: ${guildId}`);
    } else {
      // Register globally (takes ~1 hour to propagate)
      await rest.put(
        Routes.applicationCommands(clientId),
        { body: commands }
      );
      console.log('✓ Registered global commands');
    }
  } catch (error) {
    console.error('Error registering commands:', error);
  }
}
```

### Step 5: Update Main Bot File

**soundproof/src/index.ts:**
```typescript
import dotenv from 'dotenv';
import { Client, Events, GatewayIntentBits, Collection } from 'discord.js';
import { loadCommands, registerCommands } from './utils/commandLoader';
import { handleMessageWithReasoning } from './reasoning/handler';

dotenv.config();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
});

// Load commands
let commands: Collection<string, any>;

client.once(Events.ClientReady, async (c) => {
  console.log(`✓ Bot logged in as ${c.user.tag}`);
  
  // Load commands
  commands = await loadCommands(client);
  
  // Register commands (set GUILD_ID for testing, or leave null for global)
  const guildId = process.env.GUILD_ID || null;
  await registerCommands(
    process.env.DISCORD_TOKEN,
    c.application.id,
    guildId
  );
});

// Handle slash commands
client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  
  const command = commands.get(interaction.commandName);
  if (!command) return;
  
  try {
    await command.execute(interaction);
  } catch (error) {
    console.error('Command execution error:', error);
    const reply = { content: '❌ Error executing command', ephemeral: true };
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply(reply);
    } else {
      await interaction.reply(reply);
    }
  }
});

// Keep message-based reasoning as fallback
client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  await handleMessageWithReasoning(message);
});

client.login(process.env.DISCORD_TOKEN);
```

### Step 6: Update .env.example

**soundproof/.env.example:**
```
DISCORD_TOKEN=your-bot-token
NODE_ENV=development
GUILD_ID=your-guild-id-for-testing
```

### Step 7: Build & Test Locally

```powershell
cd F:\discord-aibot-monorepo\soundproof

# Compile TypeScript
npm run build

# Test with docker (optional)
docker build -t discord-bot-soundproof:latest .
docker run --env-file .env discord-bot-soundproof:latest

# Or run directly with ts-node
npm run dev
```

### Step 8: Repeat for All 5 Bots

Copy the same structure to:
- lkeff-listen
- airhornbot
- discord-aibot
- lastfm-client

Customize commands per bot:
- **soundproof:** /solve, /check, /stats
- **lkeff-listen:** /play, /recommend, /playlist
- **airhornbot:** /horn, /soundmix, /record
- **discord-aibot:** /ask, /chat, /summarize
- **lastfm-client:** /nowplaying, /stats, /top

### Step 9: Commit & Deploy

```powershell
cd F:\discord-aibot-monorepo

# Stage all changes
git add .

# Commit
git commit -m "feat: add Discord slash commands to all 5 bots"

# Rebuild Docker images
foreach ($bot in @("soundproof", "lkeff-listen", "airhornbot", "discord-aibot", "lastfm-client")) {
    cd "F:\discord-aibot-monorepo\$bot"
    npm run build
    docker build -t "discord-bot-$bot:latest" .
}

# Redeploy to Fly.io
foreach ($bot in @("soundproof", "lkeff-listen", "airhornbot", "discord-aibot", "lastfm-client")) {
    cd "F:\discord-aibot-monorepo\$bot"
    flyctl deploy -a "$bot-bot"
    Write-Host "✓ Deployed $bot" -ForegroundColor Green
}

# Verify
flyctl apps list | Select-String "bot"
```

---

## ✅ Testing

### Local Testing
1. Run bot with `npm run dev`
2. In Discord, type `/` to see commands
3. Execute `/solve x^2 + 5x + 6`
4. Verify response appears

### Production Testing
1. Check app logs: `flyctl logs -a soundproof-bot`
2. Verify slash commands appear in Discord
3. Test each command

---

## 🎉 Next: Phase B - Database & Data Persistence

After this is complete and working, move to Phase B to add:
- PostgreSQL connection
- User profiles
- Stats tracking
- Persistent data

