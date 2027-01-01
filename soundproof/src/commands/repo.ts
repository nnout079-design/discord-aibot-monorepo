import { AttachmentBuilder, ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { isCoworker } from "../security/coworkers";
import { REPO_READ_PATHS, REPO_WRITE_PATHS, configuredRepoAssistant, draftRepoReplacement, researchCommunication } from "../streaming/repo-assistant";

export const data = new SlashCommandBuilder().setName("repo").setDescription("Approved repository context, official changelog research, and reviewed display-code patches")
  .setDMPermission(false).setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand(command => command.setName("read").setDescription("Read one approved non-secret repository file")
    .addStringOption(option => option.setName("file").setDescription("Approved repository-relative file").setRequired(true).addChoices(...REPO_READ_PATHS.map(value => ({ name: value, value })))))
  .addSubcommand(command => command.setName("research").setDescription("Share approved context with OpenAI and research official stream API changelogs")
    .addStringOption(option => option.setName("topic").setDescription("Streaming API communication or changelog question; no secrets").setRequired(true).setMaxLength(500))
    .addBooleanOption(option => option.setName("confirm-sharing").setDescription("Confirm sending your topic and approved repo excerpts to OpenAI web search").setRequired(true)))
  .addSubcommand(command => command.setName("draft").setDescription("Ask OpenAI for one reviewed display/statistics patch; does not apply it")
    .addStringOption(option => option.setName("file").setDescription("Approved editable file").setRequired(true).addChoices(...REPO_WRITE_PATHS.map(value => ({ name: value, value }))))
    .addStringOption(option => option.setName("request").setDescription("Requested small display/statistics change; no secrets").setRequired(true).setMaxLength(500))
    .addBooleanOption(option => option.setName("confirm-sharing").setDescription("Confirm sending this file and change request to OpenAI").setRequired(true)))
  .addSubcommand(command => command.setName("apply").setDescription("Apply a reviewed patch with matching file revision; no tests, commit, or deploy")
    .addStringOption(option => option.setName("patch-id").setDescription("Patch ID from your draft in this channel").setRequired(true))
    .addBooleanOption(option => option.setName("confirm").setDescription("I reviewed this exact patch and approve its file edit").setRequired(true)));

const busy = new Set<string>();
const recent = new Map<string, number>();

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || !isCoworker(interaction.user)) {
    await interaction.reply({ content: "Repository tools require an approved coworker with Manage Server permission.", ephemeral: true });
    return;
  }
  const action = interaction.options.getSubcommand();
  if ((action === "draft" || action === "research") && !interaction.options.getBoolean("confirm-sharing", true)) {
    await interaction.reply({ content: "Nothing shared. Explicit provider-sharing confirmation is required.", ephemeral: true });
    return;
  }
  const scope = `${interaction.guildId}/${interaction.channelId}/${interaction.user.id}`;
  await interaction.deferReply({ ephemeral: true });
  let providerSlot = false;
  try {
    const assistant = configuredRepoAssistant();
    if (action === "draft" || action === "research") {
      const now = Date.now();
      for (const [key, at] of recent) if (now - at >= 60000) recent.delete(key);
      if (busy.has(scope) || busy.size >= 3 || recent.has(scope) || recent.size >= 500) throw new Error("Provider request limit reached.");
      busy.add(scope); recent.set(scope, now); providerSlot = true;
    }
    if (action === "read") {
      const file = await assistant.read(interaction.options.getString("file", true));
      await interaction.editReply({ content: `Approved repository file; SHA-256 ${file.revision}. No provider request made.`, files: [new AttachmentBuilder(Buffer.from(file.text), { name: "approved-source.txt" })], allowedMentions: { parse: [] } });
    } else if (action === "research") {
      const files = await Promise.all(["package.json", "soundproof/package.json", "soundproof/fly.toml"].map(file => assistant.read(file)));
      const context = files.map(file => `${file.file}\n${file.text}`).join("\n").slice(0, 8000);
      const answer = await researchCommunication(interaction.options.getString("topic", true), context);
      await interaction.editReply({ content: `${answer}\n\nResearch only: verify sources and compatibility. No repository changes or deployment performed.`, allowedMentions: { parse: [] } });
    } else if (action === "draft") {
      if (process.env.BOT_REPO_WRITE_ENABLED !== "true") throw new Error("Repository patching is disabled.");
      const file = await assistant.read(interaction.options.getString("file", true));
      const replacement = await draftRepoReplacement(interaction.options.getString("request", true), file.file, file.text);
      const patch = await assistant.propose(scope, file.file, replacement.before, replacement.after, file.revision);
      await interaction.editReply({ content: `Review the attached exact replacement before approving. Patch: ${patch.id}. Expires in five minutes. No file changed. Applying will not run tests, commit, push, or deploy.`, files: [new AttachmentBuilder(Buffer.from(JSON.stringify(patch, null, 2)), { name: "proposed-patch.json" })], allowedMentions: { parse: [] } });
    } else if (action === "apply") {
      if (process.env.BOT_REPO_WRITE_ENABLED !== "true") throw new Error("Repository patching is disabled.");
      const file = await assistant.apply(scope, interaction.options.getString("patch-id", true), interaction.options.getBoolean("confirm", true));
      await interaction.editReply({ content: `Applied reviewed patch to ${file}. It is unverified: run the project tests and review the Git diff locally before committing or deploying. No shell command, test, commit, push, or deployment was performed.`, allowedMentions: { parse: [] } });
    } else throw new Error("Unsupported repository action.");
  } catch {
    await interaction.editReply({ content: "Repository operation unavailable: check explicit configuration, sharing/patch approval, allowed file, file revision, provider configuration, or request cooldown. No automatic commit or deployment performed.", allowedMentions: { parse: [] } });
  } finally {
    if (providerSlot) busy.delete(scope);
  }
}
