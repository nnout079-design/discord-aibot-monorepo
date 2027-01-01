import { test } from "node:test";
import assert from "node:assert/strict";
import { StreamAdvisor, StreamObservation, localStreamAdvice, parseStreamObservation } from "./operations-advisor";

const scope = { guildId: "guild", channelId: "channel", game: "example", match: "round-1" };
const event = (id = "one", observedAt = 1000): StreamObservation => ({ ...scope, id, observedAt, source: "game-api", confidence: 0.9, optIn: true, flight: { fuelPercent: 10 }, base: { healthPercent: 20 } });
const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve));

test("reload validation rejects ambiguous ammo and future readiness timestamps", () => {
  const equipment = { equipped: "pulse", busy: "none", keepCurrent: false, inventory: [{ id: "pulse", loadedAmmo: 2, tags: [] }] };
  assert.throws(() => parseStreamObservation({ ...event(), equipment: { ...equipment, inventory: [{ id: "pulse", ammo: 10, tags: [] }] } }, 1001));
  assert.throws(() => parseStreamObservation({ ...event(), equipment: { ...equipment, reload: { weaponId: "pulse", state: "ready", source: "game-api", confidence: 1, observedAt: 1001 } } }, 1001));
});

test("cached reload readiness becomes unknown before the general observation expires", async () => {
  let now = 1000;
  const advisor = new StreamAdvisor(undefined, undefined, () => now);
  advisor.enqueue({ ...event(), equipment: { equipped: "pulse", busy: "none", keepCurrent: false, inventory: [{ id: "pulse", loadedAmmo: 2, usable: true, tags: [] }], reload: { weaponId: "pulse", state: "ready", source: "game-api", confidence: 1, observedAt: 1000 } } });
  await advisor.idle();
  assert.equal(advisor.read(scope).advice?.equipment?.readiness, "ready");
  now = 7000;
  assert.equal(advisor.read(scope).state, "ready");
  assert.equal(advisor.read(scope).advice?.equipment?.readiness, "unknown");
  assert.match(advisor.read(scope).advice?.equipment?.reason ?? "", /stale/);
});

test("observations require opt-in, bounded facts, freshness, and supported game-only sources", () => {
  const original = { ...event(), imageBase64: "not retained", transcript: "not retained", apiKey: "not retained" };
  const parsed = parseStreamObservation(original, 1001);
  assert.ok(!JSON.stringify(parsed).includes("not retained"));
  for (const input of [{ ...event(), optIn: false }, { ...event(), source: "voice" }, { ...event(), confidence: NaN }, { ...event(), observedAt: 5000 }, { ...event(), observedAt: -40000 }, { ...event(), flight: { fuelPercent: 101 } }]) assert.throws(() => parseStreamObservation(input, 1001));
});

test("equipment payload validation rejects invalid ammo, duplicate inventory, and unknown actions", () => {
  const equipment = { equipped: "pulse", busy: "none", keepCurrent: false, inventory: [{ id: "pulse", loadedAmmo: 1, usable: true, tags: ["light"] }] };
  assert.ok(parseStreamObservation({ ...event(), equipment }, 1001).equipment);
  for (const invalid of [{ ...equipment, busy: "execute" }, { ...equipment, inventory: [...equipment.inventory, ...equipment.inventory] }, { ...equipment, inventory: [{ id: "pulse", ammo: -1, tags: [] }] }]) assert.throws(() => parseStreamObservation({ ...event(), equipment: invalid }, 1001));
});

test("local doctrine separates command and flight advice without fabricating routes", () => {
  const advice = localStreamAdvice({ ...event(), stuck: true });
  assert.deepEqual(advice.priorities.map(item => item.layer), ["command", "flight", "unit"]);
  assert.match(advice.caveat, /No orders/);
  assert.ok(!localStreamAdvice({ ...event(), confidence: 0.2 }).equipment);
  assert.equal(localStreamAdvice({ ...event(), confidence: 0.2 }).priorities.length, 1);
});

test("enqueue is nonblocking, coalesces bursts, and rejects duplicates or reordered data", async () => {
  let now = 1002;
  const calls: string[] = [];
  const advisor = new StreamAdvisor(async observation => { calls.push(observation.id); return localStreamAdvice(observation); }, undefined, () => now);
  assert.equal(advisor.enqueue(event()).accepted, true);
  assert.equal(advisor.enqueue(event()).reason, "duplicate");
  assert.equal(advisor.enqueue(event("old", 999)).reason, "out-of-order");
  assert.equal(advisor.enqueue(event("two", 1001)).accepted, true);
  assert.equal(calls.length, 0);
  await advisor.idle();
  assert.deepEqual(calls, ["two"]);
  assert.equal(advisor.read(scope).state, "ready");
  now = 40000;
  assert.deepEqual(advisor.read(scope), { state: "stale" });
});

test("scopes and snapshots are isolated by guild, channel, game, and match", async () => {
  const advisor = new StreamAdvisor(undefined, undefined, () => 1002);
  advisor.enqueue(event());
  await advisor.idle();
  for (const variation of [{ guildId: "other" }, { channelId: "other" }, { game: "other" }, { match: "other" }]) assert.equal(advisor.read({ ...scope, ...variation }).state, "missing");
  const snapshot = advisor.read(scope);
  snapshot.observation!.flight!.fuelPercent = 99;
  assert.equal(advisor.read(scope).observation?.flight?.fuelPercent, 10);
});

test("withdrawal and newer observations discard in-flight results", async () => {
  let release!: () => void;
  const advisor = new StreamAdvisor(observation => new Promise(resolve => { release = () => resolve(localStreamAdvice(observation)); }), undefined, () => 1003);
  advisor.enqueue(event());
  await nextTurn();
  advisor.stop(scope);
  release();
  await advisor.idle();
  assert.equal(advisor.read(scope).state, "missing");
  assert.equal(advisor.metrics().discarded, 1);
});

test("only two jobs run concurrently and provider failures are explicit", async () => {
  const releases: (() => void)[] = [];
  const advisor = new StreamAdvisor(observation => new Promise(resolve => { releases.push(() => resolve(localStreamAdvice(observation))); }), undefined, () => 1002);
  for (let i = 0; i < 3; i++) advisor.enqueue({ ...event(), match: `round-${i}` });
  await nextTurn();
  assert.equal(releases.length, 2);
  assert.equal(advisor.metrics().queued, 1);
  releases[0](); releases[1]();
  await nextTurn(); await nextTurn();
  assert.equal(releases.length, 3);
  releases[2]();
  await advisor.idle();
  const failure = new StreamAdvisor(async () => { throw new Error("private provider payload"); }, undefined, () => 1002);
  failure.enqueue(event());
  await failure.idle();
  assert.equal(failure.read(scope).state, "unavailable");
  assert.ok(!JSON.stringify(failure.read(scope)).includes("private provider payload"));
});

test("equipment prompts cool down and never change observed equipment", async () => {
  let now = 1000;
  const advisor = new StreamAdvisor(undefined, undefined, () => now);
  const equipment = { equipped: "pulse", busy: "none", keepCurrent: false, switchCost: 0.2, targetTag: "heavy", reload: { weaponId: "pulse", state: "ready", source: "game-api", confidence: 1, observedAt: 1000 }, inventory: [{ id: "pulse", loadedAmmo: 10, usable: true, tags: ["light"] }, { id: "arc", loadedAmmo: 2, usable: true, tags: ["heavy"] }] };
  advisor.enqueue({ ...event(), equipment });
  await advisor.idle();
  assert.equal(advisor.read(scope).advice?.equipment?.recommended, "arc");
  now = 2000;
  advisor.enqueue({ ...event("two", now), equipment });
  await advisor.idle();
  assert.equal(advisor.read(scope).advice?.equipment?.equipped, "pulse");
  assert.equal(advisor.read(scope).advice?.equipment?.recommended, "pulse");
  assert.match(advisor.read(scope).advice?.equipment?.reason ?? "", /cooldown/);
});
