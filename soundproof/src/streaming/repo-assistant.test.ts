import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { createServer } from "node:http";
import { ChatInputCommandInteraction, PermissionFlagsBits } from "discord.js";
import { RepoAssistant, researchCommunication } from "./repo-assistant";
import { data, execute } from "../commands/repo";

const file = "soundproof/src/progress/statistics.ts";

test("repo research requires web search and an approved source from the provider", async t => {
  const requests: unknown[] = [];
  let includeOfficial = true;
  const official = "https://docs.discord.com/developers/change-log";
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    const citation = (url: string) => ({ type: "url_citation", url, title: "Release notes", start_index: 0, end_index: 10 });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "completed", output: [{ type: "message", content: [{
      type: "output_text", text: "Review the Discord release notes.", annotations: [
        citation("https://docs.discord.com.example.com/foreign"),
        ...(includeOfficial ? [citation(official)] : []),
      ],
    }] }] }));
  });
  server.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  for (const [name, value] of Object.entries({ OPENAI_BASE_URL: `http://127.0.0.1:${address.port}/v1`, OPENAI_API_KEY: "test-credential" })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  const result = await researchCommunication("Discord stream communications", "Approved example excerpt");
  assert.ok(result.includes(official));
  assert.ok(!result.includes("example.com"));
  assert.match(JSON.stringify(requests[0]), /"tool_choice":"required"/);
  assert.match(JSON.stringify(requests[0]), /"store":false/);
  includeOfficial = false;
  await assert.rejects(researchCommunication("Discord changelogs", ""), /No approved official sources/);
});

test("repository reads are allowlisted and patches require scoped explicit approval and unchanged revisions", async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bot-repo-test-"));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), "export const value = 1;\n");
  const assistant = new RepoAssistant(root);
  for (const denied of [".env", "../.env", ".git/config", "soundproof/src/security/coworkers.ts"]) await assert.rejects(assistant.read(denied));
  const original = await assistant.read(file);
  const patch = await assistant.propose("guild/channel/user", file, "value = 1", "value = 2", original.revision);
  assert.equal((await assistant.read(file)).text, original.text);
  await assert.rejects(assistant.apply("guild/channel/other", patch.id, true));
  await assert.rejects(assistant.apply("guild/channel/user", patch.id, false));
  assert.equal(await assistant.apply("guild/channel/user", patch.id, true), file);
  assert.match((await assistant.read(file)).text, /value = 2/);
  await assert.rejects(assistant.apply("guild/channel/user", patch.id, true));
  await assert.rejects(assistant.propose("scope", file, "value = 2", "value = 3", original.revision));
  const current = await assistant.read(file);
  const stale = await assistant.propose("scope", file, "value = 2", "value = 3", current.revision);
  await fs.writeFile(path.join(root, file), "export const value = 4;\n");
  await assert.rejects(assistant.apply("scope", stale.id, true));
  assert.match((await assistant.read(file)).text, /value = 4/);
});

test("patch expiry and non-unique replacements fail closed", async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bot-repo-expiry-"));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), "one one two");
  let now = 1000;
  const assistant = new RepoAssistant(root, () => now);
  const current = await assistant.read(file);
  await assert.rejects(assistant.propose("scope", file, "one", "three", current.revision));
  const patch = await assistant.propose("scope", file, "two", "three", current.revision);
  now = 400000;
  await assert.rejects(assistant.apply("scope", patch.id, true));
});

test("repo commands are restricted before source or provider access", async () => {
  const command = data.toJSON();
  assert.equal(command.dm_permission, false);
  assert.equal(command.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  const replies: unknown[] = [];
  await execute({ guildId: "guild", memberPermissions: { has: () => false }, reply: async (reply: unknown) => { replies.push(reply); } } as unknown as ChatInputCommandInteraction);
  assert.match(JSON.stringify(replies), /approved coworker/);
});
