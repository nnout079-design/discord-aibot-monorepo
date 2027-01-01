import { test } from "node:test";
import assert from "node:assert/strict";
import { SyntheticMap, demoMap } from "./navigation";

test("sandbox infantry and vehicles can exchange messages and acknowledge as recipient", () => {
  const map = demoMap();
  const units = map.getOwnedUnits();
  const outbound = map.transmit("1", "infantry-a", "vehicle-a", "  Crew,\n status? ");
  assert.equal(outbound.text, "Crew, status?");
  assert.equal(outbound.acknowledged, false);
  assert.throws(() => map.acknowledge("1", "infantry-a"), /addressed/);
  assert.throws(() => map.transmit("2", "infantry-a", "infantry-b", "Test"), /one infantry/);
  assert.throws(() => map.transmit("2", "vehicle-a", "missing", "Test"), /one infantry/);
  assert.throws(() => map.transmit("2", "vehicle-a", "infantry-a", " ".repeat(200)), /characters/);
  assert.equal(map.acknowledge("1", "vehicle-a").acknowledged, true);
  assert.equal(map.acknowledge("1", "vehicle-a").acknowledged, true);
  map.transmit("2", "vehicle-a", "infantry-a", "Crew ready.");
  assert.equal(map.transmit("2", "vehicle-a", "infantry-a", "Repeated delivery.").text, "Crew ready.");
  const log = map.radioLog();
  assert.deepEqual(log.map(({ id, acknowledged }) => [id, acknowledged]), [["2", false], ["1", true]]);
  log[0].text = "Changed outside the map";
  assert.equal(map.radioLog()[0].text, "Crew ready.");
  assert.deepEqual(demoMap().radioLog(), []);
  assert.deepEqual(map.getOwnedUnits(), units);
  assert.equal(map.status(), undefined);
});

test("routes avoid blocked terrain and vehicles cannot use infantry passages", () => {
  const map = new SyntheticMap([".......", ".#####.", "...f...", ".#####.", "......."], [
    { id: "foot", kind: "infantry", position: { x: 0, y: 2 } },
  ]);
  const route = map.route({ x: 0, y: 2 }, { x: 6, y: 2 }, "infantry");
  assert.ok(route);
  assert.ok(route!.some(point => point.x === 3 && point.y === 2));
  assert.equal(map.route({ x: 0, y: 2 }, { x: 6, y: 2 }, "vehicle"), null);
});

test("proposals reserve separated destinations and do not move before approval", () => {
  const map = demoMap();
  const before = map.getOwnedUnits();
  const proposal = map.propose("one", { x: 9, y: 6 }, 1000);
  assert.equal(proposal.state, "proposed");
  assert.deepEqual(map.getOwnedUnits(), before);
  assert.throws(() => map.step(1001));
  const goals = proposal.assignments.map(assignment => assignment.destination);
  for (let i = 0; i < goals.length; i++) for (let j = i + 1; j < goals.length; j++) {
    assert.ok(Math.abs(goals[i].x - goals[j].x) + Math.abs(goals[i].y - goals[j].y) >= 2);
  }
  assert.equal(map.propose("one", { x: 9, y: 6 }, 1001).id, proposal.id);
});

test("approved synthetic movement arrives and duplicate ticks are idempotent", () => {
  const map = new SyntheticMap(Array(8).fill("............"), [{ id: "a", kind: "infantry", position: { x: 1, y: 1 } }]);
  map.propose("one", { x: 8, y: 4 }, 1000);
  map.approve(1001);
  map.step(1002);
  const position = map.getOwnedUnits();
  map.step(1002);
  assert.deepEqual(map.getOwnedUnits(), position);
  for (let now = 1003; now < 1050 && map.status()?.state !== "arrived"; now++) map.step(now);
  assert.equal(map.status()?.state, "arrived");
});

test("demo squads reach their assigned reachable cells without overlapping", () => {
  const map = demoMap();
  map.propose("demo", { x: 9, y: 6 }, 1000);
  map.approve(1001);
  for (let now = 1002; now < 1100 && !["arrived", "failed"].includes(map.status()!.state); now++) {
    map.step(now);
    const positions = map.getOwnedUnits().map(unit => `${unit.position.x},${unit.position.y}`);
    assert.equal(new Set(positions).size, positions.length);
  }
  assert.equal(map.status()?.state, "arrived");
});

test("cancellation and timeout prevent further movement", () => {
  const map = demoMap();
  map.propose("one", { x: 9, y: 6 }, 1000);
  map.approve(1001);
  assert.equal(map.cancel().state, "cancelled");
  assert.throws(() => map.step(1002));
  map.propose("two", { x: 9, y: 6 }, 2000);
  assert.throws(() => map.approve(200000));
  assert.equal(map.status()?.state, "failed");
});

test("blocked and stalled movement exhaust bounded retries", () => {
  const map = new SyntheticMap(Array(8).fill("............"), [{ id: "a", kind: "infantry", position: { x: 1, y: 1 } }]);
  map.propose("one", { x: 8, y: 4 }, 1000);
  map.approve(1001);
  for (let now = 1002; now < 1006; now++) map.step(now, true);
  assert.equal(map.status()?.state, "failed");
  assert.match(map.status()?.reason ?? "", /stuck/);
});

test("new obstacles trigger a detour and fully blocked units fail boundedly", () => {
  const map = new SyntheticMap(Array(8).fill("............"), [{ id: "a", kind: "infantry", position: { x: 1, y: 1 } }]);
  map.propose("one", { x: 8, y: 1 }, 1000);
  map.approve(1001);
  map.setObstacle({ x: 2, y: 1 }, true);
  map.step(1002);
  assert.notDeepEqual(map.getOwnedUnits()[0].position, { x: 2, y: 1 });
  for (let now = 1003; now < 1050 && map.status()?.state !== "arrived"; now++) map.step(now);
  assert.equal(map.status()?.state, "arrived");
  const trapped = new SyntheticMap(Array(8).fill("............"), [{ id: "a", kind: "infantry", position: { x: 1, y: 1 } }]);
  trapped.propose("two", { x: 8, y: 1 }, 1000);
  trapped.approve(1001);
  for (const point of [{ x: 0, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 0 }, { x: 1, y: 2 }]) trapped.setObstacle(point, true);
  for (let now = 1002; now < 1006; now++) trapped.step(now);
  assert.equal(trapped.status()?.state, "failed");
});

test("independent sandboxes and returned snapshots cannot modify one another", () => {
  const first = demoMap();
  const second = demoMap();
  first.getOwnedUnits()[0].position.x = 99;
  assert.equal(first.getOwnedUnits()[0].position.x, 1);
  first.setObstacle({ x: 10, y: 10 }, true);
  assert.notDeepEqual(first.getMap(), second.getMap());
});

test("out-of-map and unreachable destinations fail without creating orders", () => {
  const map = demoMap();
  assert.throws(() => map.propose("one", { x: -1, y: 1 }));
  assert.equal(map.status(), undefined);
  assert.throws(() => new SyntheticMap(["..", "."], []));
});
