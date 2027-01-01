import { ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { operations, operationsAdvisor } from "../../gaming/operations";
import { isCoworker } from "../../security/coworkers";
import { streamAdvisor } from "../../streaming/operations-advisor";
import { operationsAdviceEnabled } from "../../streaming/operations-router";
import { responseStreams } from "../../streaming/text-stream";
import { companionStyle } from "../../streaming/persona";
import { formatProportion } from "../../progress/statistics";
import { OpsAiRuntime, opsStreamReport } from "../../streaming/ops-ai-runtime";

export const data = new SlashCommandBuilder()
  .setName("ops")
  .setDescription("Recommendation-only video-game operations planner; no unit control")
  .setDMPermission(false)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand(command => command.setName("cancel").setDescription("Cancel this channel and match's in-flight AI response")
    .addStringOption(option => option.setName("match").setDescription("Game match identifier").setRequired(true).setMaxLength(64)))
  .addSubcommand(command => command.setName("stream").setDescription("Read fresh advisory stream-worker results; no AI request or game control")
    .addStringOption(option => option.setName("match").setDescription("Game match identifier").setRequired(true).setMaxLength(64))
    .addStringOption(option => option.setName("game").setDescription("Game identifier used by the opted-in capture adapter").setRequired(true).setMaxLength(64)))
  .addSubcommand(command => command.setName("report").setDescription("Add an unverified report; expires in ten minutes")
    .addStringOption(option => option.setName("match").setDescription("Game and match identifier, e.g. arma-round-4").setRequired(true).setMaxLength(64))
    .addStringOption(option => option.setName("text").setDescription("In-game facts only; do not submit personal data or secrets").setRequired(true).setMaxLength(500)))
  .addSubcommand(command => command.setName("status").setDescription("Count fresh reports for this channel and match")
    .addStringOption(option => option.setName("match").setDescription("Game and match identifier").setRequired(true).setMaxLength(64)))
  .addSubcommand(command => command.setName("plan").setDescription("Send this match's reports to the selected AI provider for advice")
    .addStringOption(option => option.setName("match").setDescription("Game and match identifier").setRequired(true).setMaxLength(64))
    .addStringOption(option => option.setName("provider").setDescription("External provider receiving reports (API charges may apply)").setRequired(true)
      .addChoices({ name: "OpenAI", value: "openai" }, { name: "Claude", value: "claude" }))
    .addBooleanOption(option => option.setName("confirm-sharing").setDescription("Approve sharing game context with this provider and temporary encrypted storage in worker mode").setRequired(true))
    .addBooleanOption(option => option.setName("confirm-unknown").setDescription("Confirm a new paid attempt if the previous provider outcome is unknown"))
    .addStringOption(option => option.setName("game").setDescription("Optionally include fresh stream facts for this game identifier").setMaxLength(64))
    .addStringOption(option => option.setName("style").setDescription("Presentation only; warnings and readiness facts remain plain")
      .addChoices({ name: "Cool-headed companion", value: "cool" }, { name: "Dry dark gaming humour", value: "dark-gaming" }, { name: "Neutral", value: "neutral" }))
    .addStringOption(option => option.setName("mechanics").setDescription("Game, map scale, effective ranges, visibility; unverified and sent to provider").setMaxLength(500))
    .addStringOption(option => option.setName("hearing").setDescription("Advisory simulation only; does not amplify audio or extend detection range")
      .addChoices({ name: "Standard", value: "standard" }, { name: "Simulated amplified in-ear", value: "amplified-in-ear" }, { name: "Bilsom + Howard Leight (simulated)", value: "bilsom-howard" })));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  return executeOps(interaction);
}

export async function executeOps(interaction: ChatInputCommandInteraction, runtime?: OpsAiRuntime): Promise<void> {
  if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || !isCoworker(interaction.user)) {
    await interaction.reply({ content: "Operations requires an approved coworker with Manage Server permission in a server.", ephemeral: true });
    return;
  }
  const match = interaction.options.getString("match", true);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(match)) {
    await interaction.reply({ content: "Use letters, numbers, hyphens, or underscores for the game/match identifier.", ephemeral: true });
    return;
  }
  const jobScope = { guildId: interaction.guildId, channelId: interaction.channelId, match };
  const key = `${jobScope.guildId}/${jobScope.channelId}/${match.toLowerCase()}`;
  const action = interaction.options.getSubcommand();
  if (action === "plan" && !interaction.options.getBoolean("confirm-sharing", true)) {
    await interaction.reply({ content: "Nothing sent. Explicit confirmation is required to share reports externally.", ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    let content: string;
    if (action === "cancel") {
      const cancelled = runtime ? await runtime.cancel(jobScope) : responseStreams.cancel(key);
      content = cancelled ? "Cancellation requested. Any partial advice is withdrawn; no game action was performed." : "No AI response is running for this channel and match.";
    } else if (action === "stream") {
      if (!operationsAdviceEnabled()) throw new Error("Stream advice is disabled.");
      const game = interaction.options.getString("game", true);
      const snapshot = streamAdvisor.read({ guildId: interaction.guildId, channelId: interaction.channelId, match, game });
      content = snapshot.advice && snapshot.observation
        ? [
            `**Streaming advice (${game}/${match}, ${snapshot.observation.source}, ${Math.floor((Date.now() - snapshot.observation.observedAt) / 1000)}s old)**`,
            ...snapshot.advice.priorities.map(item => `[${item.layer}] ${item.text}`),
            ...[snapshot.observation.flight?.fuelPercent !== undefined ? `Reported fuel: ${snapshot.observation.flight.fuelPercent}%` : "", snapshot.observation.flight?.ammoPercent !== undefined ? `Reported aircraft ammo: ${snapshot.observation.flight.ammoPercent}%` : "", snapshot.observation.base ? `Reported base health: ${snapshot.observation.base.healthPercent}%` : ""].filter(Boolean),
            ...(snapshot.advice.equipment ? [`Observed equipment: ${snapshot.advice.equipment.equipped}; suggested: ${snapshot.advice.equipment.recommended ?? "unknown"}. ${snapshot.advice.equipment.reason}`] : []),
            snapshot.advice.caveat,
          ].join("\n").slice(0, 2000)
        : `Stream advice: ${snapshot.state}. Submit a fresh, opted-in observation through the protected companion API. Nothing was sent to an AI provider.`;
    } else if (action === "report") {
      const text = interaction.options.getString("text", true);
      if (runtime) await runtime.report(jobScope, interaction.id, text);
      else {
        responseStreams.cancel(key);
        operations.report(key, interaction.id, text);
      }
      content = "Unverified report recorded for this channel and match. Expires after ten minutes; held in memory only. No AI request or game action performed.";
    } else if (action === "status") {
      const status = await runtime?.status(jobScope);
      const reportCount = status?.reports ?? operations.snapshot(key).length;
      const unknown = status?.unknownAttempt ? " The provider may have charged for this attempt." : "";
      const state = status?.state ? `Latest job: ${status.state.replace(/_/g, " ")}.${unknown}` : "";
      content = [`${reportCount} fresh reports for ${match}. Reports expire after ten minutes and are lost on restart. No game adapter or unit control is connected.`, state, ...responseStreams.metrics().map(item => `${item.provider}: ${formatProportion("Completed response streams (process-wide, finished attempts)", item.completed, item.completed + item.cancelled + item.failed)} Mean first output: ${item.meanFirstOutputMs ?? "unknown"}ms. Usage available for ${item.usageSamples} completed streams.`)].filter(Boolean).join("\n");
    } else if (action === "plan") {
      const provider = interaction.options.getString("provider", true);
      if (provider !== "openai" && provider !== "claude") throw new Error("Unsupported provider.");
      const hearing = interaction.options.getString("hearing") ?? "standard";
      if (hearing !== "standard" && hearing !== "amplified-in-ear" && hearing !== "bilsom-howard") throw new Error("Unsupported hearing profile.");
      const game = interaction.options.getString("game");
      const context = {
        hearing,
        style: companionStyle(interaction.options.getString("style") ?? process.env.BOT_RESPONSE_STYLE ?? "cool"),
        gameMechanics: interaction.options.getString("mechanics") ?? undefined,
      } as const;
      if (runtime) {
        const admitted = await runtime.admit(jobScope, {
          applicationId: interaction.applicationId, interactionId: interaction.id, provider,
          game: game ?? undefined, context, confirmSharing: true,
          confirmUnknown: interaction.options.getBoolean("confirm-unknown") === true,
          streamEnabled: operationsAdviceEnabled(),
        });
        const message = admitted.state === "confirm_unknown"
          ? "The prior provider outcome is unknown and may have incurred charges. Confirm a new attempt with confirm-unknown."
          : admitted.state === "duplicate" ? "This plan request was already accepted. Check /ops status."
            : `Plan queued. Check /ops status.${admitted.priorUnknown ? " The previous attempt may also have incurred charges." : ""}`;
        await interaction.editReply({ content: message, allowedMentions: { parse: [] } });
        return;
      }
      const scope = game ? { guildId: interaction.guildId, channelId: interaction.channelId, match, game } : undefined;
      const snapshot = scope && operationsAdviceEnabled() ? streamAdvisor.read(scope) : undefined;
      if (scope && (!snapshot?.observation || snapshot.state !== "ready")) throw new Error("No fresh stream advice available.");
      const observation = snapshot?.observation;
      const streamReport = opsStreamReport(snapshot);
      const reportsAtStart = JSON.stringify(operations.snapshot(key));
      const isCurrent = () => {
        if (JSON.stringify(operations.snapshot(key)) !== reportsAtStart) return false;
        if (!scope) return true;
        const latest = operationsAdviceEnabled() ? streamAdvisor.read(scope) : undefined;
        return latest?.observation?.id === observation?.id && JSON.stringify(latest?.advice?.equipment) === JSON.stringify(snapshot?.advice?.equipment);
      };
      const plan = await operations.plan(key, operationsAdvisor(provider, context, {
        key, isCurrent,
        onText: async text => { await interaction.editReply({ content: `**Draft advice — streaming, not final; verify in game**\n${text}`, allowedMentions: { parse: [] } }); },
      }), Date.now(), streamReport);
      if (scope && streamAdvisor.read(scope).observation?.id !== observation?.id) throw new Error("Stream context changed or was withdrawn.");
      content = `**Proposed in-game priorities (${provider})**\n${plan}\n\nBased on unverified reports${observation ? " and explicitly shared stream facts" : ""} at request time; verify conditions in game. No orders executed. No raw voice, audio, or images included.${hearing !== "standard" ? " Hearing profile is advisory simulation only; no audio enhancement or added detection range." : ""}`;
    } else {
      throw new Error("Unsupported action.");
    }
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  } catch {
    await interaction.editReply({ content: "Operations unavailable: check fresh reports, provider configuration, or whether a plan is already running. No game action was performed.", allowedMentions: { parse: [] } });
  }
}
