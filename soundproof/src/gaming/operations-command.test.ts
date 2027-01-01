import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatInputCommandInteraction, PermissionFlagsBits } from "discord.js";
import { data, execute } from "../commands/gaming/ops";
import { data as mapData, execute as executeMap } from "../commands/gaming/map-sim";

test("map simulation rejects unauthorized callers and has restricted command defaults", async () => {
  const command = mapData.toJSON();
  assert.equal(command.dm_permission, false);
  assert.equal(command.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  const replies: unknown[] = [];
  await executeMap({ guildId: "guild", memberPermissions: { has: () => false }, reply: async (reply: unknown) => { replies.push(reply); } } as unknown as ChatInputCommandInteraction);
  assert.match(JSON.stringify(replies), /approved coworker/);
});

test("operations command is guild-only with restricted default permissions", () => {
  const command = data.toJSON();
  assert.equal(command.dm_permission, false);
  assert.equal(command.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  assert.deepEqual(command.options?.map(option => option.name), ["cancel", "stream", "report", "status", "plan"]);
});

test("unauthorized callers are rejected before reports or providers are accessed", async () => {
  const replies: unknown[] = [];
  await execute({ guildId: "guild", memberPermissions: { has: () => false }, reply: async (reply: unknown) => { replies.push(reply); } } as unknown as ChatInputCommandInteraction);
  assert.equal(replies.length, 1);
  assert.match(JSON.stringify(replies), /Manage Server/);
});
