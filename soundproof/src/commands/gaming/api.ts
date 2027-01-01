import { ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { isCoworker } from "../../security/coworkers";
import { GameRegion, StatsProvider, publicGameApis, statsProviderStatus } from "../../gaming/public-apis";
import { apiOptimizer } from "../../streaming/api-optimizer";
import { publicStatsWorkerEnabled, workerStats } from "../../streaming/public-stats-queue";

export const data = new SlashCommandBuilder().setName("api").setDescription("Optimized read-only public game and stream API statistics")
  .setDMPermission(false).setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand(command => command.setName("status").setDescription("Show connector configuration and process-local optimizer counters"))
  .addSubcommand(command => command.setName("stats").setDescription("Fetch a public profile, game account, or YouTube video snapshot")
    .addStringOption(option => option.setName("provider").setDescription("External API receiving this public identifier").setRequired(true)
      .addChoices({ name: "Steam", value: "steam" }, { name: "World of Tanks", value: "wot" }, { name: "World of Warships", value: "wows" }, { name: "YouTube video", value: "youtube" }))
    .addStringOption(option => option.setName("id").setDescription("Steam64/account ID or YouTube video ID; not a private token").setRequired(true).setMaxLength(32))
    .addBooleanOption(option => option.setName("confirm-sharing").setDescription("Confirm sending this ID and briefly caching public results").setRequired(true))
    .addStringOption(option => option.setName("region").setDescription("Wargaming server region").addChoices({ name: "Europe", value: "eu" }, { name: "North America", value: "na" }, { name: "Asia", value: "asia" })));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || !isCoworker(interaction.user)) {
    await interaction.reply({ content: "API tools require an approved coworker with Manage Server permission.", ephemeral: true });
    return;
  }
  const action = interaction.options.getSubcommand();
  if (action === "stats" && !interaction.options.getBoolean("confirm-sharing", true)) {
    await interaction.reply({ content: "Nothing shared. Explicit confirmation is required to query and briefly cache public results.", ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    let content: string;
    const useWorker = publicStatsWorkerEnabled();
    if (action === "status") {
      const providerStatus = useWorker ? "Public stats use the Redis queue. Provider credentials are configured on the worker." : Object.entries(statsProviderStatus()).map(([provider, configured]) => `${provider}: ${configured ? "credential entry present; not validated" : "not configured"}`).join("\n");
      content = `**Read-only API connectors**\n${providerStatus}\nProcess optimizer: ${JSON.stringify(apiOptimizer.metrics())}`;
    } else if (action === "stats") {
      const provider = interaction.options.getString("provider", true) as StatsProvider;
      const region = (interaction.options.getString("region") ?? "eu") as GameRegion;
      const id = interaction.options.getString("id", true);
      const scope = `${interaction.guildId}/${interaction.channelId}`;
      const result = await (useWorker ? workerStats(provider, id, region, scope) : publicGameApis.stats(provider, id, region, scope));
      content = [
        `**${result.provider} public snapshot — ${result.label ?? result.id}**`,
        result.battles !== undefined ? `Battles: ${result.battles}` : "",
        result.wins !== undefined ? `Wins: ${result.wins}` : "",
        result.winPercentage !== undefined ? `Historical win percentage: ${result.winPercentage.toFixed(1)}% (${result.wins}/${result.battles}); not an XP or skill level` : "",
        result.presence ? `Reported Steam game: ${result.presence}` : "",
        result.views !== undefined ? `Video views: ${result.views}` : "",
        result.likes !== undefined ? `Video likes: ${result.likes}` : "",
        result.viewers !== undefined ? `Reported concurrent viewers: ${result.viewers}` : "",
        "Missing fields are unknown, not zero. Results may be cached for up to five minutes (Steam) or thirty seconds (other providers).",
        result.caveat,
      ].filter(Boolean).join("\n");
    } else throw new Error("Unsupported API action.");
    await interaction.editReply({ content: content.slice(0, 2000), allowedMentions: { parse: [] } });
  } catch {
    await interaction.editReply({ content: "API snapshot unavailable: check configuration, identifier, visibility, region, or provider limits. No game action was performed.", allowedMentions: { parse: [] } });
  }
}
