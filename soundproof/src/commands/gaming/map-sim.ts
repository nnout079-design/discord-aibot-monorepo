import { ChatInputCommandInteraction, escapeMarkdown, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { demoMap, SyntheticMap } from "../../gaming/navigation";
import { isCoworker } from "../../security/coworkers";

const sessions = new Map<string, { map: SyntheticMap; touchedAt: number }>();
export const data = new SlashCommandBuilder()
  .setName("map-sim")
  .setDescription("Synthetic map sandbox only; never controls a live game")
  .setDMPermission(false)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addStringOption(option => option.setName("match").setDescription("Sandbox identifier; isolated to you in this channel").setRequired(true).setMaxLength(64))
  .addStringOption(option => option.setName("action").setDescription("Manual simulation action").setRequired(true)
    .addChoices(...["create", "status", "propose", "approve", "step", "cancel", "block", "unblock", "stall", "radio-send", "radio-log", "radio-ack"].map(value => ({ name: value, value }))))
  .addIntegerOption(option => option.setName("x").setDescription("Grid column, 0–11 (not metres)").setMinValue(0).setMaxValue(11))
  .addIntegerOption(option => option.setName("y").setDescription("Grid row, 0–11 (not metres)").setMinValue(0).setMaxValue(11))
  .addStringOption(option => option.setName("from").setDescription("Sending unit or acknowledging recipient").setMaxLength(64))
  .addStringOption(option => option.setName("to").setDescription("Unit receiving a radio message").setMaxLength(64))
  .addStringOption(option => option.setName("message").setDescription("In-game radio message").setMaxLength(200))
  .addStringOption(option => option.setName("message-id").setDescription("Message ID from the radio log").setMaxLength(24));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || !isCoworker(interaction.user)) {
    await interaction.reply({ content: "Map simulation requires an approved coworker with Manage Server permission.", ephemeral: true });
    return;
  }
  const match = interaction.options.getString("match", true);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(match)) {
    await interaction.reply({ content: "Use letters, numbers, hyphens, or underscores for the sandbox identifier.", ephemeral: true });
    return;
  }
  const now = Date.now();
  for (const [key, session] of sessions) if (now - session.touchedAt > 30 * 60_000) sessions.delete(key);
  const key = `${interaction.guildId}/${interaction.channelId}/${interaction.user.id}/${match.toLowerCase()}`;
  const action = interaction.options.getString("action", true);
  try {
    if (action === "create" && !sessions.has(key)) {
      if (sessions.size >= 100) throw new Error("Sandbox capacity reached; try again after idle sessions expire.");
      sessions.set(key, { map: demoMap(), touchedAt: now });
    }
    const session = sessions.get(key);
    if (!session) throw new Error("Create this sandbox first.");
    session.touchedAt = now;
    const map = session.map;
    if (action === "radio-send" || action === "radio-log" || action === "radio-ack") {
      const from = interaction.options.getString("from");
      const to = interaction.options.getString("to");
      const message = interaction.options.getString("message");
      const id = interaction.options.getString("message-id");
      let confirmation = "";
      if (action === "radio-send") {
        if (!from || !to || !message) throw new Error("Choose a sender, recipient and radio message.");
        map.transmit(interaction.id, from.trim().toLowerCase(), to.trim().toLowerCase(), message);
        confirmation = "Radio message recorded.\n";
      } else if (action === "radio-ack") {
        if (!from || !id) throw new Error("Choose the receiving unit in from and its message ID.");
        map.acknowledge(id.trim(), from.trim().toLowerCase());
        confirmation = "Radio message acknowledged.\n";
      }
      const roster = map.getOwnedUnits().map(unit => `\`${unit.id}\``).join(", ");
      const entries = map.radioLog().map(entry =>
        `\`${entry.id}\` · ${entry.from} → ${entry.to} · ${entry.acknowledged ? "acknowledged" : "awaiting acknowledgement"}\n${escapeMarkdown(entry.text)}`);
      let log = "";
      for (const entry of entries) {
        if (log.length + entry.length + 2 > 1700) break;
        log += log ? `\n\n${entry}` : entry;
      }
      await interaction.reply({
        content: `**Sandbox radio**\n${confirmation}Units: ${roster}\n${log || "No radio messages yet."}`,
        ephemeral: true, allowedMentions: { parse: [] },
      });
      return;
    }
    if (["propose", "block", "unblock"].includes(action)) {
      const x = interaction.options.getInteger("x");
      const y = interaction.options.getInteger("y");
      if (x === null || y === null) throw new Error("Both x and y are required for this action.");
      if (action === "propose") map.propose(interaction.id, { x, y }, now);
      else map.setObstacle({ x, y }, action === "block");
    } else if (action === "approve") map.approve(now);
    else if (action === "step" || action === "stall") map.step(interaction.createdTimestamp, action === "stall");
    else if (action === "cancel") map.cancel();
    else if (action !== "create" && action !== "status") throw new Error("Unsupported simulation action.");
    const rows = map.getMap().map(row => row.split(""));
    for (const unit of map.getOwnedUnits()) rows[unit.position.y][unit.position.x] = unit.kind === "vehicle" ? "V" : "I";
    const order = map.status();
    const goals = order?.assignments.map(assignment => `${assignment.unitId} → (${assignment.destination.x},${assignment.destination.y})`).join("; ");
    await interaction.reply({
      content: `**Synthetic sandbox only — no live game connection**\n\`\`\`\n${rows.map(row => row.join("")).join("\n")}\n\`\`\`\nI infantry; V vehicle; # blocked; f foot-only. Cells are not real-world distances.\nOrder: ${order?.state ?? "none"}; recovery attempts: ${order?.retries ?? 0}${order?.reason ? ` — ${order.reason}` : ""}\n${goals ?? "Propose a destination, approve, then step manually."}\nUse radio-log to see the unit IDs and recent messages.\nIn-memory, user/channel/match isolated. No autonomous timer or AI API calls.`,
      ephemeral: true, allowedMentions: { parse: [] },
    });
  } catch (error) {
    const content = error instanceof Error ? error.message : "Simulation unavailable.";
    await interaction.reply({ content: `${content}\nSynthetic simulation only; no live game action performed.`, ephemeral: true, allowedMentions: { parse: [] } });
  }
}
