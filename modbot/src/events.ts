import {
  ChannelType, ChatInputCommandInteraction, Client, Events, GuildMember,
  PermissionFlagsBits as P, SlashCommandBuilder,
} from 'discord.js';
import { startAnalysis, stopAnalysis, setConsent } from './voice-analysis';
import { moderationDisclosure } from './moderation-client';

const command = new SlashCommandBuilder().setName('event').setDescription('Opt-in event moderation').setDMPermission(false)
  .addSubcommand(s => s.setName('setup').setDescription('Create isolated event roles and channels (Manage Server required)')
    .addBooleanOption(o => o.setName('confirm').setDescription('Create new roles and channels now').setRequired(true)))
  .addSubcommand(s => s.setName('voice').setDescription('Moderate a voice participant')
    .addUserOption(o => o.setName('member').setDescription('Participant').setRequired(true))
    .addStringOption(o => o.setName('action').setDescription('Action').setRequired(true).addChoices(
      ...['mute', 'unmute', 'deafen', 'undeafen', 'disconnect', 'move'].map(name => ({ name, value: name }))))
    .addChannelOption(o => o.setName('destination').setDescription('Move destination').addChannelTypes(ChannelType.GuildVoice)))
  .addSubcommand(s => s.setName('analysis').setDescription('Start or stop consent-gated speech moderation for voice/video calls')
    .addStringOption(o => o.setName('action').setDescription('Action').setRequired(true).addChoices(
      { name: 'start', value: 'start' }, { name: 'stop', value: 'stop' }))
    .addChannelOption(o => o.setName('voice').setDescription('Voice channel').addChannelTypes(ChannelType.GuildVoice))
    .addChannelOption(o => o.setName('notice').setDescription('Participant-visible notice channel').addChannelTypes(ChannelType.GuildText))
    .addChannelOption(o => o.setName('alerts').setDescription('Private moderator channel').addChannelTypes(ChannelType.GuildText)))
  .addSubcommand(s => s.setName('consent').setDescription('Consent to or withdraw from voice/video call audio processing')
    .addBooleanOption(o => o.setName('allow').setDescription('Allow the audio processing described in the session notice').setRequired(true)));

export function canModerate(actor: GuildMember, target: GuildMember, bot: GuildMember): boolean {
  return target.id !== actor.id && target.id !== target.guild.ownerId && !target.user.bot &&
    (actor.id === actor.guild.ownerId || actor.roles.highest.comparePositionTo(target.roles.highest) > 0) &&
    bot.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

async function handle(i: ChatInputCommandInteraction): Promise<void> {
  if (!i.inCachedGuild()) throw new Error('Use this command in a server.');
  const guild = i.guild;
  const actor = await guild.members.fetch(i.user.id);
  const bot = await guild.members.fetchMe();
  const sub = i.options.getSubcommand();
  if (sub === 'consent') {
    const provider = setConsent(guild.id, actor, i.options.getBoolean('allow', true));
    await i.editReply(`Consent updated for the current session. ${moderationDisclosure(provider)} Withdrawal immediately stops capture; already submitted processing cannot be recalled.`);
    return;
  }
  if (sub === 'setup') {
    if (!actor.permissions.has(P.ManageGuild)) throw new Error('Manage Server is required.');
    if (!i.options.getBoolean('confirm', true)) throw new Error('No changes made. Set confirm to true to create event resources.');
    if (!bot.permissions.has([P.ManageRoles, P.ManageChannels])) throw new Error('Bot needs Manage Roles and Manage Channels.');
    await guild.channels.fetch();
    await guild.roles.fetch();
    if (guild.channels.cache.some(c => c.name === 'Moderated Event') || guild.roles.cache.some(r => ['Event Host', 'Event Moderator', 'Event Speaker', 'Event Viewer'].includes(r.name))) throw new Error('Event resources already exist or a previous setup was partial; review them rather than overwriting permissions.');
    const reason = `Event setup requested by ${actor.id}`;
    const host = await guild.roles.create({ name: 'Event Host', permissions: [], reason });
    const mod = await guild.roles.create({ name: 'Event Moderator', permissions: [], reason });
    const speaker = await guild.roles.create({ name: 'Event Speaker', permissions: [], reason });
    const viewer = await guild.roles.create({ name: 'Event Viewer', permissions: [], reason });
    const category = await guild.channels.create({ name: 'Moderated Event', type: ChannelType.GuildCategory, reason,
      permissionOverwrites: [
        { id: guild.id, deny: [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.RequestToSpeak, P.SendMessages] },
        { id: bot.id, allow: [P.ViewChannel, P.Connect, P.Speak, P.SendMessages, P.ReadMessageHistory, P.MuteMembers, P.DeafenMembers, P.MoveMembers] },
        ...[host, mod].map(r => ({ id: r.id, allow: [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.SendMessages, P.ReadMessageHistory, P.MuteMembers, P.DeafenMembers, P.MoveMembers] })),
        { id: speaker.id, allow: [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.ReadMessageHistory] },
        { id: viewer.id, allow: [P.ViewChannel, P.Connect, P.ReadMessageHistory], deny: [P.Speak, P.Stream, P.RequestToSpeak] },
      ] });
    await guild.channels.create({ name: 'event-call', type: ChannelType.GuildVoice, parent: category.id, reason });
    const waiting = await guild.channels.create({ name: 'event-waiting-room', type: ChannelType.GuildVoice, parent: category.id, reason });
    await waiting.permissionOverwrites.edit(speaker, { Speak: false, Stream: false });
    const notice = await guild.channels.create({ name: 'event-notices', type: ChannelType.GuildText, parent: category.id, reason });
    const back = await guild.channels.create({ name: 'event-moderators', type: ChannelType.GuildText, parent: category.id, reason });
    await back.permissionOverwrites.set([
      { id: guild.id, deny: [P.ViewChannel] },
      ...[host.id, mod.id, bot.id].map(id => ({ id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory] })),
    ]);
    await notice.send({ content: 'Event roles are assigned manually by server administrators. Viewers cannot speak or stream; speakers wait silently in the waiting room. AI analysis is OFF by default. If enabled, every human participant must opt in with /event consent before voice/video call audio is captured. Only audio is analyzed; video and screen-share frames are not captured or reviewed. Moderators review alerts; AI never punishes participants.', allowedMentions: { parse: [] } });
    await i.editReply('Created isolated event roles, call, waiting room, notices, and private moderator channel. No roles were assigned and no existing permissions were changed. Assign roles manually; Administrator and other explicit role grants can override restrictions.');
    return;
  }
  if (sub === 'analysis') {
    if (!actor.permissions.has(P.ManageGuild)) throw new Error('Manage Server is required.');
    if (i.options.getString('action', true) === 'stop') {
      stopAnalysis(guild.id);
      await i.editReply('Voice analysis stopped and session consent cleared.');
      return;
    }
    const voice = i.options.getChannel('voice', true, [ChannelType.GuildVoice]);
    const notice = i.options.getChannel('notice', true, [ChannelType.GuildText]);
    const alerts = i.options.getChannel('alerts', true, [ChannelType.GuildText]);
    await startAnalysis(voice, notice, alerts);
    await i.editReply('Session announced. Audio is paused until all current human participants consent using /event consent allow:true. New arrivals pause capture until they consent.');
    return;
  }
  const action = i.options.getString('action', true);
  const permission = action.includes('mute') ? P.MuteMembers : action.includes('deafen') ? P.DeafenMembers : P.MoveMembers;
  const target = await guild.members.fetch(i.options.getUser('member', true).id);
  const source = target.voice.channel;
  if (!source) throw new Error('Participant is not in voice.');
  if (!source.permissionsFor(actor).has([P.ViewChannel, permission]) || !source.permissionsFor(bot).has([P.ViewChannel, permission]) || !canModerate(actor, target, bot)) {
    throw new Error('Missing channel permissions or target is protected by role hierarchy.');
  }
  const reason = `Event ${action} requested by ${actor.id}`;
  if (action === 'move') {
    const dest = i.options.getChannel('destination', true, [ChannelType.GuildVoice]);
    if (!dest.permissionsFor(actor).has([P.ViewChannel, P.Connect, P.MoveMembers]) || !dest.permissionsFor(bot).has([P.ViewChannel, P.Connect, P.MoveMembers]) || !dest.permissionsFor(target).has([P.ViewChannel, P.Connect])) throw new Error('Destination permissions do not allow this move.');
    await target.voice.setChannel(dest, reason);
  } else if (action === 'disconnect') await target.voice.disconnect(reason);
  else if (action === 'mute' || action === 'unmute') await target.voice.setMute(action === 'mute', reason);
  else await target.voice.setDeaf(action === 'deafen', reason);
  await i.editReply(`Voice action ${action} completed for ${target.id}. Recorded in Discord’s audit log.`);
}

export function configuredGuildIds(): string[] {
  return [...new Set((process.env.GUILD_IDS?.trim() || process.env.GUILD_ID || '').split(',').map(id => id.trim()).filter(Boolean))];
}

export function registerEvents(client: Client): void {
  const busy = new Set<string>();
  client.once(Events.ClientReady, async () => {
    for (const guildId of configuredGuildIds()) {
      try {
        const guild = await client.guilds.fetch(guildId);
        await guild.commands.create(command);
        console.log(`[modbot] Event commands registered for guild ${guildId}.`);
      } catch {
        console.error(`[modbot] Event command registration failed for guild ${guildId}; check guild access and applications.commands scope.`);
      }
    }
  });
  client.on(Events.InteractionCreate, async i => {
    if (!i.isChatInputCommand() || i.commandName !== 'event') return;
    await i.deferReply({ ephemeral: true });
    if (!i.guildId || !configuredGuildIds().includes(i.guildId)) {
      await i.editReply('Event commands are enabled only in configured guilds.');
      return;
    }
    const key = `${i.guildId}:${i.options.getSubcommand()}`;
    if (busy.has(key)) { await i.editReply('This operation is already in progress.'); return; }
    if (i.options.getSubcommand() !== 'consent') busy.add(key);
    try { await handle(i); }
    catch (error) {
      await i.editReply(error instanceof Error && !('code' in error) ? error.message : 'Discord operation failed. Check permissions and audit log; setup may be partially complete.');
    } finally { busy.delete(key); }
  });
}
