import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import { getEpicGameLink, epicConfigurationStatus } from "../../gaming/epic";
import { getGameState, updateGameState } from "../../gaming/game-state";
import {
  clearDrivingGoal,
  DRIVING_GOAL_TYPES,
  getDrivingStatus,
  isDrivingGoalType,
  setDrivingGoal,
} from "../../gaming/driving";
import { getSituationBrief } from "../../gaming/situation-brief";
import { listRules } from "../../gaming/rules";
import { fetchStarCitizenTelemetry } from "../../gaming/star-citizen";
import { analyzeDeath, getDiagnosticSummary, requestReaInvestigation } from "../../gaming/diagnostics";
import { abortAirSupport, getAirSupportStatus, requestAirSupport } from "../../gaming/air-support";
import { DECEPTION_TACTICS, deployDeception, suggestDeception } from "../../gaming/deception";
import { getPushbulletStatus, sendPushbulletNote } from "../../notifications/pushbullet";
import { isCoworker } from "../../security/coworkers";
import { ingestConversationMessage } from "../../streaming/conversation-graph-client";
import { getFriendFoeStatus } from "../../gaming/friend-foe";
import { speakInVoiceChannel } from "../../streaming/voice-output";
import { getWorldState } from "../../gaming/world-model";

export const data = new SlashCommandBuilder()
  .setName("game")
  .setDescription("Inspect and control the game reaction engine")
  .addSubcommand((command) =>
    command
      .setName("launch")
      .setDescription("Prepare an Epic Games launch link")
      .addStringOption((option) =>
        option.setName("game").setDescription("Epic app slug or game identifier").setRequired(true)
      )
  )
  .addSubcommand((command) =>
    command.setName("friend-foe").setDescription("Review recent voice and acoustic contact cues")
  )
  .addSubcommand((command) =>
    command.setName("speak").setDescription("Speak the current situation brief in your voice channel")
  )
  .addSubcommand((command) => command.setName("status").setDescription("Show the current game telemetry state"))
  .addSubcommand((command) => command.setName("rules").setDescription("List active game reaction rules"))
  .addSubcommand((command) =>
    command.setName("diagnostics").setDescription("Summarize streaming, AI, telemetry, and bot failures")
  )
  .addSubcommand((command) =>
    command.setName("postmortem").setDescription("Analyze the latest death and prepare a safer next attempt")
  )
  .addSubcommand((command) =>
    command.setName("notifications").setDescription("Check the Pushbullet notification connection")
  )
  .addSubcommand((command) => command.setName("push-test").setDescription("Send a Pushbullet test notification"))
  .addSubcommand((command) =>
    command.setName("rea-review").setDescription("Submit redacted diagnostics to configured REA providers")
  )
  .addSubcommand((command) =>
    command
      .setName("air-support")
      .setDescription("Squad leader: task an air asset (strike, escort, transport, recon, repair, resupply)")
      .addStringOption((option) =>
        option
          .setName("mission")
          .setDescription("Mission type")
          .setRequired(true)
          .addChoices(
            { name: "strike (CAS)", value: "strike" },
            { name: "escort", value: "escort" },
            { name: "troop transport", value: "transport" },
            { name: "recon/scouting", value: "recon" },
            { name: "field repair", value: "repair" },
            { name: "resupply drop", value: "resupply" }
          )
      )
      .addStringOption((option) =>
        option
          .setName("asset")
          .setDescription("helicopter or plane")
          .setRequired(true)
          .addChoices({ name: "helicopter", value: "helicopter" }, { name: "plane", value: "plane" })
      )
      .addStringOption((option) =>
        option.setName("target").setDescription("Target grid, landmark, or objective").setRequired(false)
      )
      .addStringOption((option) =>
        option.setName("mark").setDescription("Mark type: smoke color, laser code, IR strobe").setRequired(false)
      )
      .addBooleanOption((option) =>
        option.setName("danger-close").setDescription("Friendlies inside the engagement area").setRequired(false)
      )
      .addStringOption((option) => option.setName("game").setDescription("Game name override").setRequired(false))
  )
  .addSubcommand((command) =>
    command
      .setName("air-abort")
      .setDescription("Abort inbound/on-station air support (JTAC abort procedure)")
      .addStringOption((option) =>
        option.setName("callsign").setDescription("Specific callsign; omit to abort all").setRequired(false)
      )
  )
  .addSubcommand((command) => command.setName("air-status").setDescription("Show air asset readiness and cooldowns"))
  .addSubcommand((command) =>
    command
      .setName("decoy")
      .setDescription("Deploy a deception tactic to draw fire or lure enemies")
      .addStringOption((option) =>
        option
          .setName("tactic")
          .setDescription("Tactic id (see /game tactics)")
          .setRequired(true)
          .addChoices(...DECEPTION_TACTICS.map((tactic) => ({ name: tactic.name, value: tactic.id })))
      )
      .addStringOption((option) => option.setName("game").setDescription("Game name override").setRequired(false))
  )
  .addSubcommand((command) =>
    command.setName("tactics").setDescription("List deception tactics and context-aware suggestions")
  )
  .addSubcommand((command) => command.setName("brief").setDescription("Summarize recent observed cues and uncertainty"))
  .addSubcommand((command) =>
    command
      .setName("drive")
      .setDescription("Set or inspect an advisory driving goal; does not control the game")
      .addStringOption((option) =>
        option
          .setName("goal")
          .setDescription("Driving goal")
          .setRequired(true)
          .addChoices(
            ...DRIVING_GOAL_TYPES.map((goal) => ({ name: goal, value: goal })),
            { name: "stop current goal", value: "stop" },
            { name: "show status", value: "status" }
          )
      )
      .addStringOption((option) =>
        option
          .setName("target")
          .setDescription("Player, vehicle, or place to refer to")
          .setMaxLength(80)
          .setRequired(false)
      )
  )
  .addSubcommand((command) => command.setName("star-citizen").setDescription("Fetch Star Citizen API telemetry"));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!isCoworker(interaction.user)) {
    await interaction.reply({ content: "This command is available to approved coworkers only.", ephemeral: true });
    return;
  }

  const action = interaction.options.getSubcommand();
  if (action === "launch") {
    const game = interaction.options.getString("game", true);
    const link = getEpicGameLink(game);
    await interaction.reply({
      content: `${epicConfigurationStatus()}\nLaunch locally with: \`${link.launchUri}\``,
      ephemeral: true,
    });
    return;
  }

  if (action === "rules") {
    const summary = listRules()
      .map((rule) => `• ${rule.id}: ${rule.response}`)
      .join("\n");
    await interaction.reply({ content: summary, ephemeral: true });
    return;
  }

  if (action === "friend-foe") {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Friend/foe cues require a Discord server.", ephemeral: true });
      return;
    }
    const reports = getFriendFoeStatus(interaction.guildId).slice(0, 12);
    const lines = reports.map((report) => {
      const source =
        report.source === "voice"
          ? `Whisper voice callout${report.reportedBy ? ` by <@${report.reportedBy}>` : ""}`
          : "acoustic detection";
      const remainingSeconds = Math.max(0, Math.ceil((Date.parse(report.expiresAt) - Date.now()) / 1000));
      return `• **${report.affiliation.toUpperCase()}** — ${report.target} (${source}, ${remainingSeconds}s remaining)`;
    });
    await interaction.reply({
      content: [
        "**Recent friend/foe cues (5-minute window)**",
        ...(lines.length
          ? lines
          : ["No current contact cues. Start `/stream start` in voice after everyone has consented."]),
        "Voice labels require explicit spoken callouts; acoustic detections stay unidentified. These are unverified cues, not identity or allegiance checks.",
      ]
        .join("\n")
        .slice(0, 2000),
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (action === "speak") {
    const voiceChannel = interaction.guild?.members.cache.get(interaction.user.id)?.voice.channel;
    if (!interaction.guildId || !voiceChannel?.isVoiceBased()) {
      await interaction.reply({
        content: "Join a voice channel in a server before requesting a spoken brief.",
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      const brief = await getSituationBrief(interaction.guildId);
      const cueText = brief.cues.map((cue) => `${cue.source} cue: ${cue.event}.`).join(" ");
      const world = getWorldState(interaction.guildId);
      const worldText = world.advisories.join(" ");
      await speakInVoiceChannel(voiceChannel, `${cueText} ${worldText} ${brief.guidance} ${world.caveat}`);
      await interaction.editReply(
        "Spoke the current situation brief in your voice channel. It is advisory and based only on recent cues."
      );
    } catch (error) {
      console.error("Situation brief voice playback failed:", error);
      await interaction.editReply(
        "Could not synthesize or play the situation brief. Check the OpenAI API and voice-channel permissions."
      );
    }
    return;
  }

  if (action === "notifications" || action === "push-test") {
    await interaction.deferReply({ ephemeral: true });
    if (action === "push-test") {
      const result = await sendPushbulletNote({
        title: "Soundproof gaming companion",
        body: "Pushbullet notifications are connected.",
      });
      await interaction.editReply({ content: `Pushbullet test: ${result.status}.` });
      return;
    }
    const status = await getPushbulletStatus();
    await interaction.editReply({
      content: status.connected
        ? `Pushbullet connected${status.account ? ` for ${status.account}` : ""}.`
        : `Pushbullet unavailable: ${status.error ?? "not configured"}.`,
    });
    return;
  }

  if (action === "postmortem") {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Gaming postmortems require a Discord server.", ephemeral: true });
      return;
    }
    const postmortem = analyzeDeath(interaction.guildId);
    await interaction.reply({
      content: postmortem.detected
        ? [
            `Likely cause: ${postmortem.cause} (${(postmortem.confidence * 100).toFixed(0)}% evidence confidence)`,
            `Cycle risk: ${postmortem.cycleRisk}${postmortem.repeatedPattern ? ` — ${postmortem.repeatedPattern}` : ""}`,
            `Preparation: ${postmortem.preparation.join(" ")}`,
            `Unknowns: ${postmortem.unknowns.join(" ")}`,
          ]
            .join("\n")
            .slice(0, 2000)
        : postmortem.cause,
      ephemeral: true,
    });
    return;
  }

  if (action === "brief") {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Gaming briefs require a Discord server.", ephemeral: true });
      return;
    }
    const brief = await getSituationBrief(interaction.guildId);
    const world = getWorldState(interaction.guildId);
    const cues = brief.cues.map((cue) => {
      const confidence = cue.confidence === undefined ? "" : `, ${(cue.confidence * 100).toFixed(0)}% confidence`;
      const event = cue.event.replace(/@/g, "@\u200b");
      return `• [${cue.source}, ${cue.outcome}${confidence}, ${cue.ageSeconds}s ago] ${event}`;
    });
    await interaction.reply({
      content: [
        `**Recent cues (up to 8, last 10 minutes; ${brief.advisor} advisor)**`,
        ...(cues.length ? cues : ["No current cues."]),
        ...(world.observations.length
          ? [
              "**Current world observations (confidence decays with age)**",
              ...world.observations.slice(0, 5).map((observation) => {
                const corroboration = observation.corroboratedBy.length
                  ? `; also reported by ${observation.corroboratedBy.join(", ")}`
                  : "";
                return `• ${observation.kind}: ${observation.label} (${observation.source}, ${(observation.confidence * observation.freshness * 100).toFixed(0)}% freshness-adjusted confidence, ${observation.ageSeconds}s ago${corroboration})`;
              }),
              ...world.advisories,
            ]
          : ["No recent visual, audio, or voice contacts in the short-lived world model."]),
        brief.guidance,
        world.caveat,
      ]
        .join("\n")
        .slice(0, 2000),
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (action === "drive") {
    if (!interaction.guildId || !interaction.channelId) {
      await interaction.reply({ content: "Driving goals require a server channel.", ephemeral: true });
      return;
    }

    const selectedGoal = interaction.options.getString("goal", true);
    if (selectedGoal === "status") {
      const status = getDrivingStatus(interaction.guildId);
      const goal = status.goal
        ? `Goal: **${status.goal.goal}**${status.goal.target ? ` ${status.goal.target.replace(/@/g, "@\u200b")}` : ""} (${Math.max(0, Math.ceil((Date.parse(status.goal.expiresAt) - Date.now()) / 60_000))}m remaining)`
        : "No active driving goal.";
      const vehicle = status.telemetry
        ? [
            `Latest vehicle state (${status.telemetry.game}): ${status.telemetry.vehicle.speedMetersPerSecond.toFixed(1)} m/s, heading ${status.telemetry.vehicle.headingDegrees.toFixed(0)}°, position (${status.telemetry.vehicle.position.x}, ${status.telemetry.vehicle.position.y})`,
            status.telemetry.track
              ? `Track: ${status.telemetry.track.name}${status.telemetry.track.segment ? ` — ${status.telemetry.track.segment}` : ""}`
              : "",
            `Nearby objects: ${status.telemetry.nearby.length}`,
          ]
            .filter(Boolean)
            .join("\n")
        : "No fresh vehicle telemetry. Connect a game-specific capture adapter to the protected /stream/driving/state endpoint.";
      await interaction.reply({
        content: `${goal}\n${vehicle}\nAdvisory only; this bot does not issue game controls.`,
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (selectedGoal === "stop") {
      clearDrivingGoal(interaction.guildId);
      await interaction.reply({
        content: "Cleared the active driving goal. No game controls were issued.",
        ephemeral: true,
      });
      return;
    }

    if (!isDrivingGoalType(selectedGoal)) {
      await interaction.reply({ content: "Unsupported driving goal.", ephemeral: true });
      return;
    }

    const target = interaction.options.getString("target")?.trim() || undefined;
    if (selectedGoal === "follow" && !target) {
      await interaction.reply({
        content: "The follow goal requires a player, vehicle, or place target.",
        ephemeral: true,
      });
      return;
    }
    const goal = setDrivingGoal({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      requestedBy: interaction.user.id,
      game: getGameState(interaction.guildId)?.game ?? "unknown",
      goal: selectedGoal,
      target,
    });
    void ingestConversationMessage({
      id: `driving-goal:${interaction.guildId}:${interaction.user.id}:${goal.createdAt}`,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      authorId: interaction.user.id,
      content: `driving goal ${goal.goal}${goal.target ? ` target ${goal.target}` : ""}`,
      timestamp: Date.now(),
      source: "game",
    });
    await interaction.reply({
      content: `Recorded the **${goal.goal}** driving goal${goal.target ? ` for ${goal.target.replace(/@/g, "@\u200b")}` : ""}. It expires in 30 minutes. This is an advisory intent only; no steering, throttle, brakes, or other game controls are sent.`,
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (action === "diagnostics" || action === "rea-review") {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Gaming diagnostics require a Discord server.", ephemeral: true });
      return;
    }
    const summary = getDiagnosticSummary(interaction.guildId);
    if (action === "rea-review") {
      await interaction.deferReply({ ephemeral: true });
      const providers = await requestReaInvestigation(interaction.guildId);
      await interaction.editReply({
        content: providers
          .map((item) => `${item.provider}: ${item.status}${item.reference ? ` (${item.reference})` : ""}`)
          .join("\n"),
      });
      return;
    }
    const accuracy = summary.accuracy === undefined ? "no feedback" : `${(summary.accuracy * 100).toFixed(1)}%`;
    await interaction.reply({
      content: [
        `Evidence: ${summary.total} | failures: ${summary.failures} | degraded: ${summary.degraded}`,
        `Average latency: ${summary.averageLatencyMs} ms | feedback accuracy: ${accuracy}`,
        `Likely causes: ${summary.likelyCauses.join("; ") || "none yet"}`,
        `Recommendations: ${summary.recommendations.join(" ")}`,
      ]
        .join("\n")
        .slice(0, 2000),
      ephemeral: true,
    });
    return;
  }

  if (action === "air-support") {
    if (!interaction.guildId || !interaction.channelId) {
      await interaction.reply({ content: "Air support requires a server channel.", ephemeral: true });
      return;
    }
    const assetType = interaction.options.getString("asset", true) as "helicopter" | "plane";
    const mission = interaction.options.getString("mission", true) as import("../../gaming/air-support").AirMission;
    const state = getGameState(interaction.guildId);
    await interaction.deferReply();
    const result = await requestAirSupport({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      game: interaction.options.getString("game") ?? state?.game,
      mission,
      assetType,
      target: interaction.options.getString("target") ?? undefined,
      mark: interaction.options.getString("mark") ?? undefined,
      dangerClose: interaction.options.getBoolean("danger-close") ?? false,
      requestedBy: interaction.user.username,
    });
    await interaction.editReply({
      content: [result.message, result.reaction ? `\n${result.reaction.content}` : ""].join("").slice(0, 2000),
    });
    return;
  }

  if (action === "air-abort") {
    if (!interaction.guildId || !interaction.channelId) {
      await interaction.reply({ content: "Air abort requires a server channel.", ephemeral: true });
      return;
    }
    const state = getGameState(interaction.guildId);
    const result = await abortAirSupport({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      game: state?.game,
      callsign: interaction.options.getString("callsign") ?? undefined,
      requestedBy: interaction.user.username,
    });
    await interaction.reply({ content: result.message.slice(0, 2000) });
    return;
  }

  if (action === "air-status") {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Air asset status requires a Discord server.", ephemeral: true });
      return;
    }
    const now = Date.now();
    const lines = getAirSupportStatus(interaction.guildId).map((asset) => {
      const eta =
        asset.status === "inbound" && asset.inboundUntil
          ? ` — on-station in ~${Math.max(0, Math.ceil((asset.inboundUntil - now) / 1000))}s`
          : "";
      const station =
        asset.status === "on-station" && asset.onStationUntil
          ? ` — RTB in ~${Math.max(0, Math.ceil((asset.onStationUntil - now) / 1000))}s`
          : "";
      const readyIn =
        asset.status === "cooldown" && asset.availableAt
          ? ` — ready in ~${Math.ceil((asset.availableAt - now) / 1000)}s`
          : "";
      const target = asset.lastTarget
        ? ` (last tasking: ${asset.lastTarget} by ${asset.requestedBy ?? "unknown"})`
        : "";
      const mission = asset.mission ? ` [${asset.mission}]` : "";
      return `• **${asset.callsign}** (${asset.type}, ${asset.payload}, abort ${asset.abortCode})${mission}: ${asset.status}${eta}${station}${readyIn}${target}`;
    });
    await interaction.reply({ content: `Air assets:\n${lines.join("\n")}`, ephemeral: true });
    return;
  }

  if (action === "decoy") {
    if (!interaction.guildId || !interaction.channelId) {
      await interaction.reply({ content: "Deception tactics require a server channel.", ephemeral: true });
      return;
    }
    const result = deployDeception({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      game: interaction.options.getString("game") ?? undefined,
      tacticId: interaction.options.getString("tactic", true),
      requestedBy: interaction.user.username,
    });
    await interaction.reply({
      content: [result.message, result.reaction ? `\n${result.reaction.content}` : ""].join("").slice(0, 2000),
    });
    return;
  }

  if (action === "tactics") {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Tactic suggestions require a Discord server.", ephemeral: true });
      return;
    }
    const suggestion = suggestDeception(interaction.guildId);
    const suggested = suggestion.tactics.map((t) => `• **${t.name}** — ${t.execution}`).join("\n");
    const catalog = DECEPTION_TACTICS.map((t) => `\`${t.id}\` ${t.name} (${t.category})`).join("\n");
    await interaction.reply({
      content: [`${suggestion.basis}`, suggested, "", "Full catalog:", catalog].join("\n").slice(0, 2000),
      ephemeral: true,
    });
    return;
  }

  if (action === "star-citizen") {
    if (!interaction.guildId || !interaction.channelId) {
      await interaction.reply({ content: "Star Citizen telemetry requires a server channel.", ephemeral: true });
      return;
    }
    try {
      const telemetry = await fetchStarCitizenTelemetry(interaction.guildId, interaction.channelId);
      updateGameState(telemetry);
      await interaction.reply({
        content: `Star Citizen: ${telemetry.event}\nPhase: ${telemetry.phase}\nLocation: ${telemetry.analysis || "unknown"}`,
        ephemeral: true,
      });
    } catch (error) {
      console.error("Star Citizen telemetry failed:", error);
      await interaction.reply({ content: "Star Citizen API is not configured or unavailable.", ephemeral: true });
    }
    return;
  }

  const state = interaction.guildId ? getGameState(interaction.guildId) : undefined;
  await interaction.reply({
    content: state
      ? `Game: ${state.game}\nPhase: ${state.phase}\nEvent: ${state.event}\nPlayers: ${state.players ?? "unknown"}\nUpdated: ${state.updatedAt}`
      : "No game telemetry has been received for this server.",
    ephemeral: true,
  });
}
