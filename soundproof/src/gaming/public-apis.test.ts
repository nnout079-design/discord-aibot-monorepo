import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { PublicGameApis } from "./public-apis";
import { ApiOptimizer } from "../streaming/api-optimizer";

function configure(t: TestContext, name: string): void {
  const previous = process.env[name];
  process.env[name] = "test-credential";
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

test("fifty Tank stats requests through the connector make one call per region and scope", async t => {
  configure(t, "WOT_APPLICATION_ID");
  const hosts: string[] = [];
  const apis = new PublicGameApis(new ApiOptimizer(), async url => {
    hosts.push(new URL(String(url)).hostname);
    return Response.json({ status: "ok", data: { 123: { statistics: { all: { battles: 10, wins: 6 } } } } });
  });
  const snapshots = await Promise.all(Array.from({ length: 50 }, () => apis.stats("wot", "123", "eu", "guild/channel")));
  assert.deepEqual(hosts, ["api.worldoftanks.eu"]);
  assert.ok(snapshots.every(snapshot => snapshot.winPercentage === 60));
  await apis.stats("wot", "123", "eu", "guild/channel");
  await apis.stats("wot", "123", "eu", "other/channel");
  await apis.stats("wot", "123", "na", "guild/channel");
  assert.deepEqual(hosts, ["api.worldoftanks.eu", "api.worldoftanks.eu", "api.worldoftanks.com"]);
});

test("Wargaming API errors and YouTube throttle responses update provider cooldowns", async t => {
  configure(t, "WOT_APPLICATION_ID");
  configure(t, "YOUTUBE_API_KEY");
  const optimizer = new ApiOptimizer();
  const apis = new PublicGameApis(optimizer, async input => {
    if (new URL(String(input)).hostname === "api.worldoftanks.eu") {
      return Response.json({ status: "error", error: { code: 407, message: "REQUEST_LIMIT_EXCEEDED" } });
    }
    return Response.json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, { status: 403 });
  });
  await assert.rejects(apis.stats("wot", "123", "eu", "guild/channel"), /Public statistics unavailable/);
  await assert.rejects(apis.stats("youtube", "Abcdef12345", "eu", "guild/channel"), /Public statistics unavailable/);
  assert.equal(optimizer.metrics().rateLimited, 2);
  assert.equal(optimizer.metrics().cacheEntries, 0);
});
