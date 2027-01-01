import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { Redis } from "ioredis";
import { PublicGameApis } from "../gaming/public-apis";
import { ApiOptimizer } from "./api-optimizer";
import { PublicStatsQueue } from "./public-stats-queue";

const testRedis = process.env.SOUNDPROOF_TEST_REDIS_URL;

test("Redis coalesces public lookup requests across bot and worker connections", { skip: !testRedis, timeout: 15000 }, async t => {
  const connections = Array.from({ length: 4 }, () => new Redis(testRedis!, { commandTimeout: 1500, maxRetriesPerRequest: 0 }));
  t.after(() => connections.forEach(connection => connection.disconnect()));
  await Promise.all(connections.map(connection => connection.ping()));
  const namespace = `test-${randomUUID()}`;
  const [botA, botB, workerA, workerB] = connections.map(connection => new PublicStatsQueue(connection, namespace));
  const id = "123456";
  const calls: string[] = [];
  const previousKey = process.env.WOT_APPLICATION_ID;
  process.env.WOT_APPLICATION_ID = "test-credential";
  t.after(() => {
    if (previousKey === undefined) delete process.env.WOT_APPLICATION_ID;
    else process.env.WOT_APPLICATION_ID = previousKey;
  });
  const client = new PublicGameApis(new ApiOptimizer(), async url => {
    const target = new URL(String(url));
    calls.push(target.hostname);
    await delay(30);
    if (target.searchParams.get("account_id") === "429") {
      return Response.json({}, { status: 429, headers: { "Retry-After": "2" } });
    }
    return Response.json({ status: "ok", data: { [id]: { statistics: { all: { battles: 10, wins: 6 } } } } });
  });

  const stop = new AbortController();
  const loop = async (worker: PublicStatsQueue) => {
    while (!stop.signal.aborted) {
      if (!await worker.runOne("wot", client, stop.signal)) await delay(15);
    }
  };
  const workers = [loop(workerA), loop(workerB)];
  try {
    const snapshots = await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 === 0 ? botA : botB).stats("wot", id, "eu", "guild/channel")));
    assert.ok(snapshots.every(result => result.winPercentage === 60));
    assert.deepEqual(calls, ["api.worldoftanks.eu"]);
    await botB.stats("wot", id, "eu", "guild/channel");
    assert.equal(calls.length, 1);
    await botB.stats("wot", id, "na", "guild/channel");
    await botA.stats("wot", id, "eu", "other/channel");
    assert.deepEqual(calls, ["api.worldoftanks.eu", "api.worldoftanks.com", "api.worldoftanks.eu"]);

    await assert.rejects(botA.stats("wot", "429", "eu", "guild/channel"), /Public statistics unavailable/);
    const prefix = `soundproof:stats:v1:{${namespace}:wot}`;
    assert.ok(await connections[1].pttl(`${prefix}:cooldown`) > 0);
    const next = botB.stats("wot", id, "eu", "fresh/channel");
    for (let i = 0; i < 20 && !await connections[1].zcard(`${prefix}:queue`); i++) await delay(10);
    assert.equal(await connections[1].zcard(`${prefix}:queue`), 1);
    const freshWorker = new PublicStatsQueue(connections[3], namespace);
    assert.equal(await freshWorker.runOne("wot", client), false);
    assert.equal((await next).wins, 6);
  } finally {
    stop.abort();
    await Promise.all(workers);
  }
});
