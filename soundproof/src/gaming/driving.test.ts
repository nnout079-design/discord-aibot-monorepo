import test from "node:test";
import assert from "node:assert/strict";
import { clearDrivingGoal, getDrivingStatus, recordDrivingTelemetry, setDrivingGoal } from "./driving";

const guildId = () => `driving-${Math.random().toString(36).slice(2)}`;

test("driving goals are scoped to a guild and expire", () => {
  const id = guildId();
  const created = setDrivingGoal(
    { guildId: id, channelId: "channel", requestedBy: "user", game: "Racing game", goal: "follow", target: "Alex" },
    1_000
  );
  assert.equal(created.expiresAt, new Date(1_000 + 30 * 60 * 1000).toISOString());
  assert.equal(getDrivingStatus(id, 2_000).goal?.target, "Alex");
  assert.equal(getDrivingStatus(`${id}-other`, 2_000).goal, undefined);
  assert.equal(getDrivingStatus(id, 1_000 + 30 * 60 * 1000).goal, undefined);
});

test("driving goals can be cleared", () => {
  const id = guildId();
  setDrivingGoal({ guildId: id, channelId: "channel", requestedBy: "user", game: "game", goal: "park" });
  clearDrivingGoal(id);
  assert.equal(getDrivingStatus(id).goal, undefined);
});

test("valid driving telemetry captures vehicle, nearby objects, and track context", () => {
  const id = guildId();
  const result = recordDrivingTelemetry(
    {
      guildId: id,
      channelId: "channel",
      game: "racer",
      vehicle: { position: { x: 4, y: 7, z: 1 }, speedMetersPerSecond: 22, headingDegrees: 180 },
      nearby: [{ type: "vehicle", label: "teammate", position: { x: 5, y: 8 }, distanceMeters: 1.4 }],
      track: {
        name: "Circuit",
        segment: "north bend",
        lap: 2,
        totalLaps: 5,
        waypoints: [{ x: 0, y: 0 }, { x: 1, y: 2 }],
      },
    },
    5_000
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.telemetry.vehicle.position, { x: 4, y: 7, z: 1 });
  assert.equal(result.telemetry.nearby[0].distanceMeters, 1.4);
  assert.deepEqual(result.telemetry.track, {
    name: "Circuit",
    segment: "north bend",
    lap: 2,
    totalLaps: 5,
    waypoints: [{ x: 0, y: 0 }, { x: 1, y: 2 }],
  });
  assert.equal(getDrivingStatus(id, 5_001).telemetry?.game, "racer");
});

test("invalid or oversized vehicle telemetry is rejected", () => {
  const base = {
    guildId: guildId(),
    channelId: "channel",
    game: "racer",
    vehicle: { position: { x: 0, y: 0 }, speedMetersPerSecond: 10, headingDegrees: 90 },
    nearby: [],
  };
  assert.equal(recordDrivingTelemetry({ ...base, vehicle: { ...base.vehicle, speedMetersPerSecond: -1 } }).ok, false);
  assert.equal(recordDrivingTelemetry({ ...base, vehicle: { ...base.vehicle, headingDegrees: 361 } }).ok, false);
  assert.equal(
    recordDrivingTelemetry({ ...base, nearby: Array.from({ length: 51 }, () => ({ type: "obstacle", position: { x: 0, y: 0 } })) }).ok,
    false
  );
  assert.equal(
    recordDrivingTelemetry({ ...base, nearby: [{ type: "vehicle", position: { x: Number.NaN, y: 0 } }] }).ok,
    false
  );
});

test("driving telemetry expires when it is stale", () => {
  const id = guildId();
  const result = recordDrivingTelemetry(
    {
      guildId: id,
      channelId: "channel",
      game: "racer",
      vehicle: { position: { x: 0, y: 0 }, speedMetersPerSecond: 0, headingDegrees: 0 },
      nearby: [],
    },
    10_000
  );
  assert.equal(result.ok, true);
  assert.equal(getDrivingStatus(id, 40_001).telemetry, undefined);
});
