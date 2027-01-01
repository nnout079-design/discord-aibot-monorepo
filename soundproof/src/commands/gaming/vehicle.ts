import { ChatInputCommandInteraction, escapeMarkdown, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { isCoworker } from "../../security/coworkers";
import { VehicleSignals } from "../../gaming/vehicle-signals";

const signals = new VehicleSignals();
const choices = ["go", "stop", "left", "right", "forward", "reverse", "slow", "hold", "rally", "emergency-stop"];

export const data = new SlashCommandBuilder()
  .setName("vehicle")
  .setDescription("Opt-in infantry-to-driver signaling; advisory only, no game control")
  .setDMPermission(false)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addStringOption(option => option.setName("match").setDescription("Shared match identifier in this channel").setRequired(true).setMaxLength(64))
  .addStringOption(option => option.setName("action").setDescription("Vehicle signaling action").setRequired(true)
    .addChoices(...["join-driver", "join-infantry", "signal", "ack", "cancel", "leave", "status"].map(value => ({ name: value, value }))))
  .addStringOption(option => option.setName("vehicle").setDescription("Vehicle identifier; default vehicle-a").setMaxLength(32))
  .addStringOption(option => option.setName("signal").setDescription("Instruction to send").addChoices(...choices.map(value => ({ name: value, value }))))
  .addIntegerOption(option => option.setName("x").setDescription("Rally marker X; game-defined grid only").setMinValue(0).setMaxValue(99))
  .addIntegerOption(option => option.setName("y").setDescription("Rally marker Y; game-defined grid only").setMinValue(0).setMaxValue(99));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || !isCoworker(interaction.user)) {
    await interaction.reply({ content: "Vehicle signaling requires an approved coworker with Manage Server permission.", ephemeral: true });
    return;
  }
  const match = interaction.options.getString("match", true).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(match)) {
    await interaction.reply({ content: "Use letters, numbers, hyphens, or underscores for the match identifier.", ephemeral: true });
    return;
  }
  const scope = `${interaction.guildId}/${interaction.channelId}/${match}`;
  const action = interaction.options.getString("action", true);
  const vehicle = interaction.options.getString("vehicle")?.trim().toLowerCase() ?? "vehicle-a";
  try {
    if (action === "signal") {
      const signal = interaction.options.getString("signal") as Parameters<VehicleSignals["signal"]>[4] | null;
      const x = interaction.options.getInteger("x");
      const y = interaction.options.getInteger("y");
      if (!signal || (x === null) !== (y === null)) throw new Error("Choose a signal and provide both rally marker coordinates, or neither.");
      const instruction = signals.signal(scope, interaction.user.id, interaction.id, vehicle, signal, x === null || y === null ? undefined : { x, y });
      const marker = instruction.marker ? ` Marker: (${instruction.marker.x},${instruction.marker.y}); game-defined grid.` : "";
      await interaction.reply({
        content: `${instruction.emergency ? "**EMERGENCY STOP**" : `**Vehicle signal: ${escapeMarkdown(instruction.signal)}**`}\nVehicle \`${escapeMarkdown(instruction.vehicle)}\` — <@${instruction.driver}>, acknowledge after reviewing.${marker}\nPending for two minutes; advisory only—no vehicle control or automation was sent.`,
        allowedMentions: { users: [instruction.driver] },
      });
      return;
    }
    if (["join-driver", "join-infantry", "leave"].includes(action)) {
      const text = action === "leave" ? signals.leave(scope, interaction.user.id) : signals.join(scope, interaction.user.id, action === "join-driver" ? "driver" : "infantry", vehicle);
      await interaction.reply({ content: `${text}\nAdvisory signaling only; no live game connection.`, ephemeral: true });
      return;
    }
    if (action === "ack" || action === "cancel") {
      const instruction = action === "ack" ? signals.acknowledge(scope, interaction.user.id, vehicle) : signals.cancel(scope, interaction.user.id, vehicle);
      await interaction.reply({
        content: `**Vehicle ${action === "ack" ? "acknowledgement" : "cancellation"}**\n\`${escapeMarkdown(instruction.vehicle)}\`: <@${instruction.from}> and <@${instruction.driver}>, ${escapeMarkdown(instruction.signal)} is ${instruction.state}. Advisory only—no vehicle action was performed.`,
        allowedMentions: { users: [instruction.from, instruction.driver] },
      });
      return;
    }
    const status = signals.status(scope);
    const rows = status.vehicles.map(entry => {
      const instruction = entry.instruction;
      return `\`${escapeMarkdown(entry.vehicle)}\`: ${entry.driverAssigned ? "driver assigned" : "no driver"}${instruction ? ` · ${escapeMarkdown(instruction.signal)} ${instruction.state}` : ""}`;
    });
    await interaction.reply({
      content: `**Vehicle signaling status**\nInfantry: ${status.infantry}\n${rows.length ? rows.join("\n") : "No vehicles joined."}\nIn-memory for ten idle minutes; advisory only and not live game state.`,
      ephemeral: true, allowedMentions: { parse: [] },
    });
  } catch (error) {
    const content = error instanceof Error ? error.message : "Vehicle signaling unavailable.";
    await interaction.reply({ content: `${content}\nAdvisory signaling only; no game action performed.`, ephemeral: true, allowedMentions: { parse: [] } });
  }
}
