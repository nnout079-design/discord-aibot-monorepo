import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getWorldState,
  recordAudioObservations,
  recordTelemetryObservations,
  recordVisualObservations,
  recordWorldObservation,
} from "./world-model";

test("world state retains source, rough confidence, freshness, and cross-source support", () => {
  const now = Date.now();
  recordWorldObservation(
    {
      guildId: "world-cross-source",
      channelId: "game",
      game: "example",
      source: "audio",
      kind: "air-contact",
      label: "helicopter",
      confidence: 0.8,
    },
    now
  );
  recordWorldObservation(
    {
      guildId: "world-cross-source",
      channelId: "game",
      game: "example",
      source: "vision",
      kind: "air-contact",
      label: "possible air contact",
      confidence: 0.55,
    },
    now + 5_000
  );

  const state = getWorldState("world-cross-source", now + 10_000);

  assert.equal(state.observations.length, 2);
  assert.deepEqual(state.observations[0].corroboratedBy, ["audio"]);
  assert.equal(state.observations[0].ageSeconds, 5);
  assert.ok(state.observations[0].freshness < 1);
  assert.match(state.advisories[0], /confirm/);
  assert.match(state.caveat, /hidden game state is unknown/);
});

test("world cues from another channel or game do not corroborate each other", () => {
  const now = Date.now();
  for (const [channelId, game] of [
    ["other-channel", "example"],
    ["game", "other-game"],
  ]) {
    recordWorldObservation(
      {
        guildId: "world-scope",
        channelId,
        game,
        source: "vision",
        kind: "air-contact",
        label: "possible air contact",
        confidence: 0.55,
      },
      now
    );
  }
  recordWorldObservation(
    {
      guildId: "world-scope",
      channelId: "game",
      game: "example",
      source: "audio",
      kind: "air-contact",
      label: "helicopter",
      confidence: 0.8,
    },
    now + 5_000
  );

  const state = getWorldState("world-scope", now + 6_000);

  assert.equal(state.observations.length, 3);
  assert.deepEqual(state.observations[0].corroboratedBy, []);
  assert.deepEqual(state.observations[1].corroboratedBy, []);
  assert.deepEqual(state.observations[2].corroboratedBy, []);
});

test("audio observations include supported labels above threshold and never infer allegiance", () => {
  const observations = recordAudioObservations(
    {
      guildId: "world-audio-map",
      channelId: "game",
      game: "example",
      detections: [
        { label: "Helicopter", score: 0.9 },
        { label: "Gunshot, gunfire", score: 0.72 },
        { label: "Speech", score: 0.95 },
      ],
      threshold: 0.7,
    },
    Date.now()
  );

  assert.deepEqual(observations.map((observation) => observation.kind), ["air-contact", "gunfire"]);
  assert.ok(observations.every((observation) => observation.affiliation === "unknown"));
});

test("visual cues are category-only and short-lived", () => {
  const now = Date.now();
  const observations = recordVisualObservations({
    guildId: "world-visual-expiration",
    channelId: "game",
    game: "example",
    description: "An aircraft is visible over the capture point.",
  }, now);

  assert.deepEqual(observations.map((observation) => observation.kind), ["air-contact", "objective"]);
  assert.equal(observations[0].confidence, 0.55);
  assert.equal(getWorldState("world-visual-expiration", now + 61_000).observations.length, 0);
});

test("telemetry observations capture vehicle context and replace stale snapshots", () => {
  const now = Date.now();
  const telemetry = {
    guildId: "world-telemetry",
    channelId: "game",
    game: "example",
    observedAt: new Date(now).toISOString(),
    vehicle: {
      position: { x: 10, y: 20, z: 3 },
      speedMetersPerSecond: 15,
      headingDegrees: 90,
    },
    nearby: [
      { type: "vehicle" as const, label: "unknown vehicle", position: { x: 12, y: 23 }, distanceMeters: 3.6 },
      { type: "obstacle" as const, label: "barrier", position: { x: 15, y: 25 } },
    ],
  };

  recordTelemetryObservations(telemetry, now);
  recordTelemetryObservations(
    {
      ...telemetry,
      observedAt: new Date(now + 1_000).toISOString(),
      vehicle: { ...telemetry.vehicle, position: { x: 11, y: 20, z: 3 } },
    },
    now + 1_000
  );
  const state = getWorldState("world-telemetry", now + 2_000);

  assert.equal(state.observations.length, 3);
  assert.ok(state.observations.some((observation) => observation.kind === "vehicle-state"));
  assert.ok(state.observations.some((observation) => observation.kind === "ground-vehicle"));
  assert.ok(state.observations.some((observation) => observation.kind === "obstacle"));
  assert.ok(state.observations.some((observation) => observation.label.includes("(11.0, 20.0, 3.0)")));
  assert.equal(getWorldState("world-telemetry", now + 31_000).observations.length, 0);
});

test("voice-contact observations expire after the configured voice retention window", () => {
  const now = Date.now();
  recordWorldObservation(
    {
      guildId: "world-voice-expiration",
      channelId: "voice",
      game: "example",
      source: "voice",
      kind: "contact-callout",
      label: "aircraft at six o'clock",
      confidence: 0.6,
      affiliation: "hostile",
    },
    now
  );

  assert.equal(getWorldState("world-voice-expiration", now + 4 * 60_000).observations.length, 1);
  assert.equal(getWorldState("world-voice-expiration", now + 6 * 60_000).observations.length, 0);
});
