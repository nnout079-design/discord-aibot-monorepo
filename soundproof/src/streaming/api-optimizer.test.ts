import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiOptimizer, retryAfterMilliseconds } from "./api-optimizer";

test("live calls use a bounded cancellation deadline and never enter the public cache", async () => {
  let cacheCalls = 0;
  const optimizer = new ApiOptimizer(() => ({
    get: async () => { cacheCalls++; return null; },
    set: async () => { cacheCalls++; },
  }));
  let aborted = false;
  await assert.rejects(optimizer.execute({
    provider: "openai", scope: "test", key: "voice", priority: "live", cache: "public", timeoutMs: 20,
    run: signal => new Promise((_resolve, reject) => signal.addEventListener("abort", () => {
      aborted = true;
      reject(signal.reason);
    }, { once: true })),
  }));
  assert.equal(aborted, true);
  assert.equal(optimizer.metrics().active, 0);
  let calls = 0;
  const run = async () => { calls++; return "result"; };
  const request = { provider: "openai" as const, scope: "test", key: "voice", cache: "public" as const, deduplicate: true, run };
  await Promise.all([optimizer.execute(request), optimizer.execute(request)]);
  assert.equal(calls, 2);
  assert.equal(cacheCalls, 0);
});

test("cancellation after admission but before dispatch does not call the provider", async () => {
  const optimizer = new ApiOptimizer();
  const controller = new AbortController();
  let called = false;
  const pending = optimizer.execute({
    provider: "openai", scope: "test", key: "cancel-before-dispatch", signal: controller.signal,
    run: async () => { called = true; },
  });
  controller.abort();
  await assert.rejects(pending);
  assert.equal(called, false);
  assert.equal(optimizer.metrics().active, 0);
});

test("fifty identical public reads deduplicate, cache, isolate scopes, and return defensive copies", async () => {
  const optimizer = new ApiOptimizer();
  let calls = 0;
  const request = { provider: "wot" as const, scope: "guild/channel", key: "eu:123", cache: "public" as const, deduplicate: true, run: async () => { calls++; return { battles: 10 }; } };
  const results = await Promise.all(Array.from({ length: 50 }, () => optimizer.execute(request)));
  assert.equal(calls, 1);
  assert.equal(optimizer.metrics().deduplicated, 49);
  results[0].battles = 999;
  assert.equal((await optimizer.execute(request)).battles, 10);
  assert.equal(calls, 1);
  await optimizer.execute({ ...request, scope: "other/channel" });
  assert.equal(calls, 2);
});

test("AI, voice, frames, and private reads are not cached or shared", async () => {
  const optimizer = new ApiOptimizer();
  let calls = 0;
  for (const provider of ["openai", "claude", "whisper", "audio-events"] as const) {
    const request = { provider, scope: "guild/channel/match", key: "private", cache: "public" as const, ttlMs: 300000, deduplicate: true, run: async () => ++calls };
    await optimizer.execute(request); await optimizer.execute(request);
  }
  assert.equal(calls, 8);
  assert.equal(optimizer.metrics().cacheEntries, 0);
});

test("priority queue is bounded, runs live work first, and releases permits idempotently", async () => {
  const optimizer = new ApiOptimizer(undefined, 1, 1, 2);
  const release = await optimizer.acquire("openai");
  const order: string[] = [];
  const low = optimizer.acquire("openai", "background").then(done => { order.push("low"); done(); done(); });
  const live = optimizer.acquire("openai", "live").then(done => { order.push("live"); done(); });
  await assert.rejects(optimizer.acquire("steam"));
  release();
  await Promise.all([low, live]);
  assert.deepEqual(order, ["live", "low"]);
  assert.equal(optimizer.metrics().active, 0);
});

test("queued cancellation and queue timeouts never dispatch work", async () => {
  const optimizer = new ApiOptimizer(undefined, 1, 1);
  const release = await optimizer.acquire("claude");
  const controller = new AbortController();
  const waiting = optimizer.acquire("claude", "live", controller.signal);
  controller.abort();
  await assert.rejects(waiting);
  await assert.rejects(optimizer.acquire("claude", "normal", undefined, 10));
  assert.equal(optimizer.metrics().dispatched, 1);
  release();
});

test("Retry-After is respected without retrying the failed API call", async () => {
  assert.equal(retryAfterMilliseconds("2", 1000), 2000);
  assert.equal(retryAfterMilliseconds(new Date(5000).toUTCString(), 1000), 4000);
  const optimizer = new ApiOptimizer();
  let calls = 0;
  await assert.rejects(optimizer.execute({ provider: "wot", scope: "guild", key: "one", run: async () => { calls++; throw { status: 429, headers: new Headers({ "retry-after": "0.02" }) }; } }));
  assert.equal(calls, 1);
  const release = await optimizer.acquire("wot");
  release();
  assert.equal(optimizer.metrics().rateLimited, 1);
});

test("metrics expose completed work, failures, latency, and provider cooldowns without request data", async () => {
  const optimizer = new ApiOptimizer();
  await optimizer.execute({ provider: "steam", scope: "private-scope", key: "private-key", run: async () => "ok" });
  await assert.rejects(optimizer.execute({ provider: "wot", scope: "private-scope", key: "private-key", run: async () => { throw { status: 429, headers: new Headers({ "retry-after": "1" }) }; } }));
  const metrics = optimizer.metrics();
  assert.equal(metrics.completed, 1);
  assert.equal(metrics.failed, 1);
  assert.ok(metrics.totalLatencyMs >= 0);
  assert.ok(metrics.cooldownRemainingMs.wot > 0);
  assert.ok(!JSON.stringify(metrics).includes("private-"));
});

test("optional cache errors fall back locally without leaking errors or losing results", async () => {
  const optimizer = new ApiOptimizer(() => ({ get: async () => { throw new Error("private connection detail"); }, set: async () => { throw new Error("private connection detail"); } }));
  const value = await optimizer.execute({ provider: "steam", scope: "guild", key: "one", cache: "public", run: async () => ({ ok: true }) });
  assert.deepEqual(value, { ok: true });
  assert.equal(optimizer.metrics().cacheErrors, 2);
  assert.ok(!JSON.stringify(optimizer.metrics()).includes("private connection detail"));
});
