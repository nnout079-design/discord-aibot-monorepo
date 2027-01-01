import assert from "node:assert/strict";
import { ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, ServerResponse } from "node:http";
import { AddressInfo } from "node:net";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import { OpsAiLedger, OpsJobInput } from "./ops-ai-ledger";
import type { PermitCommitFault } from "./ops-ai-test-db";
import { OpsAiEnvelopes, OpsWorkerStage } from "./ops-ai-worker";
import { OpsAiRedis } from "./ops-ai-dispatcher";
import { OpsAiRuntime } from "./ops-ai-runtime";
import { Operations } from "../gaming/operations";
import { StreamAdvisor } from "./operations-advisor";
import { createOperationsRouter } from "./operations-router";
import type { ChatInputCommandInteraction } from "discord.js";
import express from "express";

const database = process.env.SOUNDPROOF_OPS_TEST_DATABASE_URL;
const redisUrl = process.env.SOUNDPROOF_TEST_REDIS_URL;
const secret = Buffer.alloc(32, 23);
const envelopes = new OpsAiEnvelopes(secret);

function events(response: ServerResponse, entries: Array<[string | undefined, object]>): void {
  for (const [event, body] of entries) {
    if (event) response.write(`event: ${event}\n`);
    response.write(`data: ${JSON.stringify(body)}\n\n`);
  }
}

function fixture() {
  const requests: Array<{ path: string | undefined; body: { model: string } }> = [];
  let mode: "complete" | "hold" | "error" = "complete";
  let aborted = 0;
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const part of request) chunks.push(Buffer.from(part));
    requests.push({ path: request.url, body: JSON.parse(Buffer.concat(chunks).toString()) });
    if (mode === "error") {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: "fixture failure" } }));
      return;
    }
    response.writeHead(200, {
      "content-type": "text/event-stream", "x-request-id": "openai-fixture", "request-id": "claude-fixture",
    });
    const claude = request.url === "/v1/messages";
    if (claude) {
      events(response, [
        ["message_start", { type: "message_start", message: { usage: { input_tokens: 4 } } }],
        ["content_block_delta", { type: "content_block_delta", delta: { type: "text_delta", text: "Fixture advice" } }],
      ]);
    } else {
      const chunk = { choices: [{ index: 0, delta: { content: "Fixture advice" }, finish_reason: null }] };
      events(response, [[undefined, chunk]]);
    }
    if (mode === "hold") {
      response.once("close", () => { aborted++; });
      return;
    }
    if (claude) {
      events(response, [
        ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } }],
        ["message_stop", { type: "message_stop" }],
      ]);
    } else {
      events(response, [
        [undefined, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }],
        [undefined, { choices: [], usage: { prompt_tokens: 4, completion_tokens: 3 } }],
      ]);
      response.write("data: [DONE]\n\n");
    }
    response.end();
  });
  return { server, requests, setMode: (value: typeof mode) => { mode = value; }, aborts: () => aborted };
}

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!await check()) {
    if (Date.now() >= deadline) throw new Error("Fixture condition was not reached.");
    await delay(20);
  }
}

function processResult(child: ChildProcess) {
  const signals: Array<{ stage?: OpsWorkerStage; completed?: boolean }> = [];
  child.on("message", message => { signals.push(message as typeof signals[number]); });
  const exited = once(child, "exit");
  return {
    child,
    exited,
    async at(stage: OpsWorkerStage) {
      await until(() => signals.some(message => message.stage === stage) || child.exitCode !== null);
      assert(signals.some(message => message.stage === stage), `Worker did not reach ${stage}`);
    },
    async complete(expected: boolean) {
      const [code] = await exited;
      assert.equal(code, 0);
      assert(signals.some(message => message.completed === expected));
    },
    async kill() {
      assert(child.kill("SIGKILL"));
      const [code, signal] = await exited;
      assert.equal(code, null);
      assert.equal(signal, "SIGKILL");
    },
  };
}

test("durable ops AI against PostgreSQL and local providers", { skip: !database, timeout: 300_000 }, async t => {
  const schema = "ops_ai_test_" + randomBytes(8).toString("hex");
  const admin = new Pool({ connectionString: database });
  const pool = new Pool({ connectionString: database, options: "-c search_path=" + schema + ",public" });
  const children = new Set<ChildProcess>();
  const api = fixture();
  t.after(async () => {
    for (const child of children) child.kill("SIGKILL");
    api.server.closeAllConnections();
    if (api.server.listening) await new Promise<void>(resolve => api.server.close(() => resolve()));
    await pool.end();
    try { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await admin.end(); }
  });

  await admin.query(`CREATE SCHEMA ${schema}`);
  for (const migration of ["001_combat_foundation.sql", "002_ops_ai_jobs.sql", "003_ops_ai_recovery.sql"]) {
    await pool.query(await readFile(join(__dirname, "../../migrations", migration), "utf8"));
  }
  api.server.listen(0, "127.0.0.1");
  await once(api.server, "listening");
  const endpoint = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
  const ledger = new OpsAiLedger(pool);
  const fixtureHeartbeatMs = 600_000;
  let epoch = await ledger.startGateway(fixtureHeartbeatMs);
  let serial = 0;

  function input(provider: OpsJobInput["provider"] = "openai", timestamp = Date.now() - 500): OpsJobInput {
    const n = ++serial;
    return {
      scope: { guildId: "g", channelId: "c", match: "Round-" + n },
      applicationId: "app",
      interactionId: (((BigInt(timestamp) - 1420070400000n) << 22n) | BigInt(n)).toString(),
      gatewayEpoch: epoch, scopeRevision: 0,
      provider, model: "fixture-" + provider, sharingConfirmed: true, authorizationConfirmed: true,
      promptEnvelope: envelopes.sealPrompt({ system: "Fixture system", content: "Fixture input" }),
      freshUntil: new Date(Date.now() + 20_000), deadline: new Date(Date.now() + 15_000),
    };
  }

  function worker(id: string, stage?: OpsWorkerStage, fault?: PermitCommitFault, namespace?: string) {
    const child = fork(join(__dirname, "ops-ai-test-worker.js"),
      [schema, id, endpoint, secret.toString("hex"), stage ?? "", fault ?? "", namespace ?? ""], { execArgv: [] });
    children.add(child);
    child.once("exit", () => children.delete(child));
    return processResult(child);
  }

  async function load(id: string) {
    return (await pool.query(`SELECT j.state, j.reply_envelope, j.delivery_version, a.request_id, a.input_tokens,
      a.output_tokens, a.job_id AS attempt_id FROM ops_ai_jobs j LEFT JOIN ops_ai_attempts a ON a.job_id=j.id
      WHERE j.id=$1`, [id])).rows[0];
  }

  async function waitForLease(id: string): Promise<void> {
    await until(async () => (await pool.query(
      "SELECT lease_until <= clock_timestamp() AS expired FROM ops_ai_jobs WHERE id=$1", [id])).rows[0].expired);
  }

  async function keepFixtureFresh(id: string): Promise<void> {
    // Keep context fresh while process startup and termination run on the test host.
    // Admission still uses the production deadline, which the runtime test verifies separately.
    await pool.query(`UPDATE ops_ai_jobs SET deadline=clock_timestamp()+interval '90 seconds',
      fresh_until=clock_timestamp()+interval '91 seconds' WHERE id=$1`, [id]);
  }

  async function acceptRestartFixture(request: OpsJobInput) {
    const job = await ledger.accept(request);
    await keepFixtureFresh(job.id);
    return job;
  }

  await t.test("concurrent acceptance deduplicates the interaction and fences the active scope", async () => {
    const first = input();
    const [a, b] = await Promise.all([ledger.accept(first), ledger.accept(first)]);
    assert.equal(a.id, b.id);
    assert.deepEqual([a.duplicate, b.duplicate].sort(), [false, true]);
    const competing = input();
    const alternate = input();
    const occupants = await Promise.allSettled([ledger.accept(competing), ledger.accept({ ...alternate, scope: competing.scope })]);
    assert.equal(occupants.filter(result => result.status === "fulfilled").length, 1);
    assert.notEqual((await ledger.accept(input())).id, a.id);
    assert.equal((await pool.query("SELECT 1 FROM ops_ai_intents WHERE job_id=$1 AND kind='dispatch'", [a.id])).rowCount, 1);
    await assert.rejects(ledger.accept(input("openai", Date.now() - 16 * 60_000)), /expired/i);
    await assert.rejects(ledger.accept({ ...input(), sharingConfirmed: false }), /consent/i);
  });

  await t.test("leases fence stale owners and only one connection wins the permit", async () => {
    const { id } = await ledger.accept(input());
    const original = await ledger.claim(id, 50);
    assert(original);
    await waitForLease(id);
    const replacement = await ledger.claim(id, 2000);
    assert(replacement && replacement.lease.version > original.lease.version);
    assert.equal(await ledger.dispatchPermit(original.lease), undefined);
    assert.equal(await ledger.checkpoint(original.lease, Buffer.from("old")), false);
    assert.equal(await ledger.finish(original.lease, Buffer.from("old"), {}), false);
    const permits = await Promise.all([ledger.dispatchPermit(replacement.lease), ledger.dispatchPermit(replacement.lease)]);
    const winner = permits.filter(permit => permit !== undefined);
    assert.equal(winner.length, 1);
    winner[0]();
    assert.throws(winner[0], /already consumed/i);
    assert.equal((await pool.query("SELECT 1 FROM ops_ai_attempts WHERE job_id=$1", [id])).rowCount, 1);
  });

  await t.test("context revision, freshness and restore quarantine prevent dispatch", async () => {
    const old = input();
    const { id } = await ledger.accept(old);
    const claimed = await ledger.claim(id, 2000);
    assert(claimed);
    await ledger.invalidate(old.scope, epoch, "report_changed");
    assert.equal(await ledger.dispatchPermit(claimed.lease), undefined);
    await assert.rejects(ledger.accept({ ...input(), scope: old.scope }), /stale/i);
    const expiring = await ledger.accept(input());
    const expiringLease = await ledger.claim(expiring.id, 2000);
    assert(expiringLease);
    await pool.query(`UPDATE ops_ai_jobs
      SET fresh_until=clock_timestamp()-interval '1 second', deadline=clock_timestamp()-interval '2 seconds'
      WHERE id=$1`, [expiring.id]);
    assert.equal(await ledger.dispatchPermit(expiringLease.lease), undefined);
    await ledger.claim(expiring.id, 2000);
    assert.equal((await load(expiring.id)).state, "expired");

    const restoreInput = input();
    const restoreJob = await ledger.accept(restoreInput);
    await ledger.pauseAfterRestore();
    assert.equal(await ledger.claim(restoreJob.id, 2000), undefined);
    assert.equal((await load(restoreJob.id)).state, "cancelled");
    epoch = await ledger.startGateway(fixtureHeartbeatMs);
    await assert.rejects(ledger.accept({ ...restoreInput, gatewayEpoch: epoch }), /invalid/i);
    await delay(550); // The input helper intentionally dates interactions half a second in the past.
  });

  const matrix: Array<[OpsWorkerStage, number, boolean, OpsJobInput["provider"]]> = [
    ["before_marker", 1, true, "openai"],
    ["after_marker", 0, false, "claude"],
    ["before_result", 1, false, "openai"],
    ["after_result", 1, false, "claude"],
  ];
  for (const [stage, total, replacementCompletes, provider] of matrix) {
    await t.test(`process killed at ${stage} produces ${total} provider requests in total`, async () => {
      const first = api.requests.length;
      const { id } = await acceptRestartFixture(input(provider));
      const initial = worker(id, stage);
      await initial.at(stage);
      await initial.kill();
      if (stage !== "after_result") await waitForLease(id);
      await worker(id).complete(replacementCompletes);
      assert.equal(api.requests.length - first, total);
      const row = await load(id);
      if (stage === "after_marker" || stage === "before_result") {
        assert.equal(row.state, "outcome_unknown");
        assert.equal(row.reply_envelope, null);
        assert.equal(row.attempt_id, id);
        assert.equal(row.request_id, stage === "before_result" ? "openai-fixture" : null);
        return;
      }
      assert.equal(row.state, "completed");
      assert.equal(envelopes.open(row.reply_envelope, "reply"), "Fixture advice");
      assert.equal(row.request_id, provider + "-fixture");
      assert.equal(row.input_tokens, 4);
      assert.equal(row.output_tokens, 3);
      assert.equal(api.requests[first].path, provider === "openai" ? "/chat/completions" : "/v1/messages");
      assert.equal(api.requests[first].body.model, "fixture-" + provider);
      assert.equal((await pool.query("SELECT 1 FROM ops_ai_intents WHERE job_id=$1 AND kind='delivery' AND version=$2",
        [id, row.delivery_version])).rowCount, 1);
    });
  }

  await t.test("lost commit acknowledgement and repeated execution never send a request", async () => {
    const first = api.requests.length;
    const { id } = await acceptRestartFixture(input());
    await worker(id, undefined, "lose_ack").complete(false);
    await worker(id).complete(false);
    assert.equal(api.requests.length, first);
    const row = await load(id);
    assert.equal(row.attempt_id, id);
    assert.equal(row.state, "outcome_unknown");
  });

  await t.test("a rolled-back marker leaves the first provider request eligible after lease expiry", async () => {
    const first = api.requests.length;
    const { id } = await acceptRestartFixture(input());
    await worker(id, undefined, "rollback").complete(false);
    assert.equal(api.requests.length, first);
    assert.equal((await load(id)).attempt_id, null);
    await waitForLease(id);
    await worker(id).complete(true);
    assert.equal(api.requests.length - first, 1);
  });

  await t.test("duplicate deliveries race across two workers without another provider request", async () => {
    const first = api.requests.length;
    const { id } = await acceptRestartFixture(input("claude"));
    const initial = worker(id, "after_result");
    const duplicate = worker(id, "after_result");
    await until(async () => (await load(id)).state === "completed");
    // The winner pauses after the terminal transaction while the loser exits normally.
    const winner = await Promise.race([initial.at("after_result").then(() => initial, () => duplicate),
      duplicate.at("after_result").then(() => duplicate, () => initial)]);
    winner.child.send("continue");
    await Promise.all([winner.complete(true), (winner === initial ? duplicate : initial).complete(false)]);
    assert.equal(api.requests.length - first, 1);
    assert.equal((await pool.query(`SELECT 1 FROM ops_ai_intents i JOIN ops_ai_jobs j ON j.id=i.job_id
      AND i.version=j.delivery_version WHERE j.id=$1 AND i.kind='delivery'`, [id])).rowCount, 1);
  });

  await t.test("a retryable HTTP response produces exactly one outbound request", async () => {
    const first = api.requests.length;
    api.setMode("error");
    try {
      const { id } = await acceptRestartFixture(input());
      await worker(id).complete(false);
      await worker(id).complete(false);
      assert.equal(api.requests.length - first, 1);
      assert.equal((await load(id)).state, "outcome_unknown");
    } finally { api.setMode("complete"); }
  });

  await t.test("cancel before permit and while streaming preserves withdrawal", async () => {
    const first = api.requests.length;
    const queued = input();
    const { id } = await acceptRestartFixture(queued);
    const initial = worker(id, "before_marker");
    await initial.at("before_marker");
    await ledger.invalidate(queued.scope, epoch, "cancelled");
    initial.child.send("continue");
    await initial.complete(false);
    assert.equal(api.requests.length, first);
    assert.equal((await load(id)).attempt_id, null);

    api.setMode("hold");
    try {
      const streaming = input("claude");
      const active = await acceptRestartFixture(streaming);
      const running = worker(active.id);
      await until(async () => !!(await load(active.id)).reply_envelope);
      await ledger.invalidate(streaming.scope, epoch, "cancelled");
      await running.complete(false);
      await until(() => api.aborts() === 1);
      await worker(active.id).complete(false);
      const row = await load(active.id);
      assert.equal(row.state, "cancelled");
      assert.equal(row.reply_envelope, null);
      assert.equal(row.request_id, "claude-fixture");
      assert.equal(row.attempt_id, active.id);
      assert.equal(api.requests.length - first, 1);
    } finally { api.setMode("complete"); }
  });

  await t.test("two Redis worker processes recover after losing a published job and reclaim abandoned entries", { skip: !redisUrl }, async t => {
    assert(redisUrl);
    epoch = await ledger.startGateway(fixtureHeartbeatMs);
    const queue = OpsAiRedis.connect(redisUrl, schema);
    t.after(async () => {
      try { await queue.redis.del(queue.stream); }
      finally { queue.redis.disconnect(); }
    });
    await until(() => queue.redis.status === "ready");
    const count = api.requests.length;
    const recoverable = await acceptRestartFixture(input());
    const before = worker(recoverable.id, "before_marker", undefined, schema);
    await before.at("before_marker");
    await until(async () => !!(await pool.query(`SELECT published_at FROM ops_ai_intents
      WHERE job_id=$1 AND kind='dispatch'`, [recoverable.id])).rows[0].published_at);
    await before.kill();
    await queue.redis.del(queue.stream);
    const replicas = [worker("", undefined, undefined, schema), worker("", undefined, undefined, schema)];
    try {
      await until(async () => (await load(recoverable.id)).state === "completed");
      assert.equal(api.requests.length - count, 1);
      await queue.ensureGroup();
      // Assign duplicate deliveries to an abandoned consumer, then let a replica reclaim them.
      const abandoned = await queue.redis.multi()
        .xadd(queue.stream, "*", "job", recoverable.id, "version", "0")
        .xadd(queue.stream, "*", "job", recoverable.id, "version", "0")
        .xreadgroup("GROUP", "ai-workers", "abandoned", "COUNT", 2, "STREAMS", queue.stream, ">")
        .exec();
      assert.equal((abandoned?.[2]?.[1] as Array<[string, unknown[]]>)[0][1].length, 2);
      await until(async () => Number((await queue.redis.xpending(queue.stream, "ai-workers"))[0]) === 0);
      const entries = await queue.redis.xrange(queue.stream, "-", "+");
      assert(entries.length > 0);
      for (const [, fields] of entries) assert.deepEqual(fields, ["job", recoverable.id, "version", "0"]);
      assert.equal(api.requests.length - count, 1);

      api.setMode("hold");
      try {
        const previousAborts = api.aborts();
        const streaming = input("claude");
        const job = await acceptRestartFixture(streaming);
        await until(async () => !!(await load(job.id)).reply_envelope);
        // Commit through Postgres alone to simulate dropping the cancellation notification.
        await ledger.invalidate(streaming.scope, epoch, "cancelled");
        await until(() => api.aborts() > previousAborts);
        assert.equal((await load(job.id)).state, "cancelled");
        assert.equal((await load(job.id)).reply_envelope, null);
        assert.equal(api.requests.length - count, 2);
      } finally {
        api.setMode("complete");
      }
    } finally {
      await Promise.all(replicas.map(replica => replica.kill()));
    }
    const marked = await acceptRestartFixture(input("claude"));
    const after = worker(marked.id, "after_marker", undefined, schema);
    await after.at("after_marker");
    await after.kill();
    await queue.redis.del(queue.stream);
    const replacement = worker("", undefined, undefined, schema);
    try {
      await until(async () => (await load(marked.id)).state === "outcome_unknown");
      assert.equal(api.requests.length - count, 2);
    } finally {
      await replacement.kill();
    }
  });

  await t.test("durable command gates and context mutations preserve cancellation and isolate selected games", async t => {
    const configured = process.env.COWORKER_DISCORD_USER_IDS;
    process.env.COWORKER_DISCORD_USER_IDS = "ops-fixture";
    const { executeOps } = await import("../commands/gaming/ops.js");
    if (configured === undefined) delete process.env.COWORKER_DISCORD_USER_IDS;
    else process.env.COWORKER_DISCORD_USER_IDS = configured;
    const reports = new Operations();
    const advisor = new StreamAdvisor();
    const runtime = await OpsAiRuntime.start(ledger, envelopes, { reports, advisor, heartbeatMs: 120_000 });
    t.after(() => runtime.close());
    const oldIngestToken = process.env.STREAM_INGEST_TOKEN;
    const oldStreamFlag = process.env.STREAM_ADVICE_ENABLED;
    process.env.STREAM_INGEST_TOKEN = "ops-fixture";
    process.env.STREAM_ADVICE_ENABLED = "true";
    const app = express();
    app.use(express.json(), createOperationsRouter(advisor, runtime));
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(async () => {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      if (oldIngestToken === undefined) delete process.env.STREAM_INGEST_TOKEN;
      else process.env.STREAM_INGEST_TOKEN = oldIngestToken;
      if (oldStreamFlag === undefined) delete process.env.STREAM_ADVICE_ENABLED;
      else process.env.STREAM_ADVICE_ENABLED = oldStreamFlag;
    });
    const ingest = (path: string, value: unknown, token = "ops-fixture") => fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}`,
      { method: "POST", headers: { "content-type": "application/json", "x-stream-token": token }, body: JSON.stringify(value) },
    );
    const config = input();
    const scope = config.scope;
    const key = [scope.guildId, scope.channelId, scope.match.toLowerCase()].join("/");
    function request(game?: string) {
      const next = input();
      return { applicationId: next.applicationId, interactionId: next.interactionId, provider: next.provider,
        game, context: {}, confirmSharing: true, confirmUnknown: false, streamEnabled: true };
    }
    const command = async (confirmed: boolean, authorized: boolean, source = request()) => {
      const replies: string[] = [];
      let deferred = false;
      await executeOps({
        ...source, id: source.interactionId, guildId: scope.guildId, channelId: scope.channelId,
        user: { id: "ops-fixture" }, memberPermissions: { has: () => authorized },
        options: {
          getSubcommand: () => "plan",
          getString: (name: string) => ({ match: scope.match, provider: source.provider })[name as "match" | "provider"] ?? null,
          getBoolean: (name: string) => name === "confirm-sharing" && confirmed,
        },
        reply: async (value: { content: string }) => { replies.push(value.content); },
        deferReply: async (value: { ephemeral: boolean }) => { deferred = value.ephemeral; },
        editReply: async (value: { content: string }) => { replies.push(value.content); },
      } as unknown as ChatInputCommandInteraction, runtime);
      return { replies: replies.join("\n"), deferred };
    };
    assert.match((await command(true, false)).replies, /Manage Server/);
    assert.match((await command(false, true)).replies, /Explicit confirmation/);
    assert.equal((await pool.query("SELECT 1 FROM ops_ai_jobs WHERE match=$1", [scope.match.toLowerCase()])).rowCount, 0);
    await runtime.report(scope, "report-1", "Unverified fixture report.");
    const fromDiscord = request();
    const accepted = await command(true, true, fromDiscord);
    assert(accepted.deferred);
    assert.match(accepted.replies, /Plan queued/);
    const id = await ledger.findInteraction(scope, fromDiscord.applicationId, fromDiscord.interactionId);
    assert(id);
    await keepFixtureFresh(id);
    assert.match((await command(true, true, fromDiscord)).replies, /already accepted/);
    const claim = await ledger.claim(id, 5000);
    assert(claim);
    await runtime.report(scope, "report-2", "Report replacement invalidates the plan.");
    assert.equal(await ledger.dispatchPermit(claim.lease), undefined);
    assert.equal((await load(id)).state, "cancelled");
    assert.equal(reports.snapshot(key).length, 2);
    const base = { ...scope, game: "game-a", source: "game-api", optIn: true, confidence: 0.9 };
    const observedAt = Date.now() - 50;
    await runtime.ingest({ ...base, id: "original", observedAt });
    await advisor.idle();
    const streamJob = await runtime.admit(scope, request(base.game));
    assert(streamJob.state === "queued");
    await runtime.withdraw({ ...base, game: "unrelated" });
    await runtime.cancel({ ...scope, channelId: "other-channel" });
    assert.equal((await load(streamJob.id)).state, "queued");
    await runtime.ingest({ ...base, id: "replace", observedAt: Date.now() });
    await advisor.idle();
    assert.equal((await load(streamJob.id)).state, "cancelled");
    const withdrawn = await runtime.admit(scope, request(base.game));
    assert(withdrawn.state === "queued");
    assert.equal((await ingest("stop", base, "invalid")).status, 401);
    assert.equal((await ingest("stop", base)).status, 200);
    assert.equal((await load(withdrawn.id)).state, "cancelled");
    assert.equal(advisor.read(base).state, "missing");

    const readyAt = Date.now() - 500;
    await runtime.ingest({ ...base, id: "reload", observedAt: readyAt, equipment: {
      equipped: "pulse", busy: "none", keepCurrent: false,
      inventory: [{ id: "pulse", loadedAmmo: 1, usable: true, tags: [] }],
      reload: { weaponId: "pulse", state: "ready", source: "game-api", confidence: 1, observedAt: readyAt },
    } });
    await advisor.idle();
    const ready = await runtime.admit(scope, request(base.game));
    assert(ready.state === "queued");
    const saved = (await pool.query("SELECT deadline FROM ops_ai_jobs WHERE id=$1", [ready.id])).rows[0];
    assert.equal((saved.deadline as Date).getTime(), readyAt + 5000);
    await until(() => Date.now() >= readyAt + 5000);
    assert.equal(await ledger.claim(ready.id, 1000), undefined);
    assert.equal((await load(ready.id)).state, "expired");

    const stale = await runtime.admit(scope, request());
    assert(stale.state === "queued");
    await keepFixtureFresh(stale.id);
    const staleClaim = await ledger.claim(stale.id, 5000);
    assert(staleClaim);
    await ledger.dispatchPermit(staleClaim.lease);
    await ledger.stop(staleClaim.lease, {}, false);
    assert.equal((await runtime.admit(scope, request())).state, "confirm_unknown");
    const pending = await runtime.admit(scope, { ...request(), confirmUnknown: true });
    assert(pending.state === "queued" && pending.priorUnknown);
    const awaiting = input();
    await runtime.report(awaiting.scope, "completed", "Result is awaiting Discord delivery.");
    const committed = await runtime.admit(awaiting.scope, request());
    assert(committed.state === "queued");
    await keepFixtureFresh(committed.id);
    const committedLease = await ledger.claim(committed.id, 5000);
    assert(committedLease);
    await ledger.dispatchPermit(committedLease.lease);
    assert(await ledger.finish(committedLease.lease, envelopes.seal("Saved reply.", "reply"), {}));
    const active = input();
    await runtime.report(active.scope, "active", "A provider has started.");
    const streaming = await runtime.admit(active.scope, request());
    assert(streaming.state === "queued");
    await keepFixtureFresh(streaming.id);
    const activeLease = await ledger.claim(streaming.id, 5000);
    assert(activeLease);
    await ledger.dispatchPermit(activeLease.lease);
    const nextRuntime = await OpsAiRuntime.start(ledger, envelopes);
    t.after(() => nextRuntime.close());
    assert.equal((await load(pending.id)).state, "cancelled");
    assert.equal((await load(committed.id)).reply_envelope, null);
    assert.equal((await load(committed.id)).state, "cancelled");
    assert.equal(await ledger.checkpoint(activeLease.lease, Buffer.from("stale")), false);
    await assert.rejects(runtime.report(scope, "fail", "Should not enter the report store."), /unavailable/i);
    await assert.rejects(runtime.admit(scope, request()), /unavailable/i);
    assert.equal((await ingest("event", { ...base, id: "stale-owner", observedAt: Date.now() })).status, 503);
    assert.equal(reports.snapshot(key).length, 2);
  });
});
