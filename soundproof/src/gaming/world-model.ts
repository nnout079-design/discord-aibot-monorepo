import type { DrivingTelemetry } from "./driving";

export type WorldSource = "vision" | "audio" | "voice" | "telemetry";
export type WorldEventKind =
  | "air-contact"
  | "ground-vehicle"
  | "vehicle-state"
  | "obstacle"
  | "explosion"
  | "gunfire"
  | "objective"
  | "warning"
  | "contact-callout";
export type WorldAffiliation = "friendly" | "hostile" | "unknown";

export interface WorldObservationInput {
  guildId: string;
  channelId: string;
  game: string;
  source: WorldSource;
  kind: WorldEventKind;
  label: string;
  confidence: number;
  affiliation?: WorldAffiliation;
}

export interface WorldObservation extends WorldObservationInput {
  observedAt: string;
  expiresAt: string;
}

export interface CurrentWorldObservation extends WorldObservation {
  ageSeconds: number;
  freshness: number;
  corroboratedBy: WorldSource[];
}

export interface WorldState {
  observations: CurrentWorldObservation[];
  advisories: string[];
  caveat: string;
}

const RETENTION_MS: Record<WorldSource, number> = {
  vision: 60_000,
  audio: 90_000,
  voice: 5 * 60_000,
  telemetry: 30_000,
};
const CORROBORATION_WINDOW_MS = 30_000;
const DUPLICATE_WINDOW_MS = 10_000;
const MAX_OBSERVATIONS_PER_GUILD = 200;
const MAX_GUILDS = 500;
const observationsByGuild = new Map<string, WorldObservation[]>();

function boundedConfidence(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function normalizeLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 100) || "unspecified contact";
}

export function recordWorldObservation(input: WorldObservationInput, now = Date.now()): WorldObservation | undefined {
  if (!input.guildId || !input.channelId || !input.game || !input.label.trim()) return undefined;
  const label = normalizeLabel(input.label);
  const confidence = boundedConfidence(input.confidence);
  const ttl = RETENTION_MS[input.source];
  if (!ttl) return undefined;

  const observation: WorldObservation = {
    ...input,
    label,
    confidence,
    affiliation: input.affiliation ?? "unknown",
    observedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttl).toISOString(),
  };
  const retained = (observationsByGuild.get(input.guildId) ?? []).filter(
    (item) => Date.parse(item.expiresAt) > now
  );
  const duplicateIndex = retained.findIndex(
    (item) =>
      item.channelId === observation.channelId &&
      item.game === observation.game &&
      item.source === observation.source &&
      item.kind === observation.kind &&
      item.label.toLowerCase() === observation.label.toLowerCase() &&
      item.affiliation === observation.affiliation &&
      now - Date.parse(item.observedAt) <= DUPLICATE_WINDOW_MS
  );
  if (duplicateIndex >= 0) retained.splice(duplicateIndex, 1);
  retained.push(observation);
  if (retained.length > MAX_OBSERVATIONS_PER_GUILD) {
    retained.splice(0, retained.length - MAX_OBSERVATIONS_PER_GUILD);
  }
  if (!observationsByGuild.has(input.guildId) && observationsByGuild.size >= MAX_GUILDS) {
    const oldestGuildId = observationsByGuild.keys().next().value;
    if (oldestGuildId) observationsByGuild.delete(oldestGuildId);
  }
  observationsByGuild.set(input.guildId, retained);
  return observation;
}

function audioKind(label: string): WorldEventKind | undefined {
  if (/\b(?:aircraft|airplane|helicopter|jet|propeller|drone|uav|quadcopter|rotorcraft)\b/i.test(label))
    return "air-contact";
  if (/\b(?:gunshot|gunfire|machine gun|artillery)\b/i.test(label)) return "gunfire";
  if (/\b(?:explosion|blast|爆発)\b/i.test(label)) return "explosion";
  if (/\b(?:tank|vehicle|car|truck|motorcycle|engine|aircraft engine)\b/i.test(label)) return "ground-vehicle";
  if (/\b(?:siren|alarm|horn)\b/i.test(label)) return "warning";
  return undefined;
}

export function recordAudioObservations(
  input: {
    guildId: string;
    channelId: string;
    game: string;
    detections: Array<{ label: string; score: number }>;
    threshold: number;
  },
  now = Date.now()
): WorldObservation[] {
  const recorded: WorldObservation[] = [];
  for (const detection of input.detections) {
    const kind = audioKind(detection.label);
    if (!kind || !Number.isFinite(detection.score) || detection.score < input.threshold) continue;
    const observation = recordWorldObservation(
      {
        guildId: input.guildId,
        channelId: input.channelId,
        game: input.game,
        source: "audio",
        kind,
        label: detection.label,
        confidence: detection.score,
      },
      now
    );
    if (observation) recorded.push(observation);
  }
  return recorded;
}

export function recordVisualObservations(input: {
  guildId: string;
  channelId: string;
  game: string;
  description: string;
}, now = Date.now()): WorldObservation[] {
  const description = input.description.slice(0, 1000);
  const patterns: Array<{ kind: WorldEventKind; pattern: RegExp; label: string }> = [
    { kind: "air-contact", pattern: /\b(?:aircraft|airplane|helicopter|jet|drone|uav|rotorcraft)\b/i, label: "possible air contact" },
    { kind: "gunfire", pattern: /\b(?:gunfire|gunshot|machine gun|shots fired)\b/i, label: "possible gunfire" },
    { kind: "explosion", pattern: /\b(?:explosion|explosive|blast)\b/i, label: "possible explosion" },
    { kind: "ground-vehicle", pattern: /\b(?:tank|vehicle|car|truck|motorcycle)\b/i, label: "possible ground vehicle" },
    { kind: "objective", pattern: /\b(?:objective|capture point|checkpoint|mission marker)\b/i, label: "objective-related visual" },
    { kind: "warning", pattern: /\b(?:warning|damage|fire|critical|low health)\b/i, label: "possible visual warning" },
  ];

  return patterns.flatMap(({ kind, pattern, label }) => {
    if (!pattern.test(description)) return [];
    const observation = recordWorldObservation({
      guildId: input.guildId,
      channelId: input.channelId,
      game: input.game,
      source: "vision",
      kind,
      label,
      confidence: 0.55,
    }, now);
    return observation ? [observation] : [];
  });
}

export function recordTelemetryObservations(telemetry: DrivingTelemetry, now = Date.now()): WorldObservation[] {
  const existing = observationsByGuild.get(telemetry.guildId) ?? [];
  observationsByGuild.set(
    telemetry.guildId,
    existing.filter(
      (observation) =>
        observation.source !== "telemetry" ||
        observation.channelId !== telemetry.channelId ||
        observation.game !== telemetry.game
    )
  );

  const position = telemetry.vehicle.position;
  const coordinates = [position.x, position.y, position.z].filter((value) => value !== undefined);
  const recorded = [
    recordWorldObservation(
      {
        guildId: telemetry.guildId,
        channelId: telemetry.channelId,
        game: telemetry.game,
        source: "telemetry",
        kind: "vehicle-state",
        label: `player vehicle at (${coordinates.map((value) => value.toFixed(1)).join(", ")}), ${telemetry.vehicle.speedMetersPerSecond.toFixed(1)} m/s, heading ${telemetry.vehicle.headingDegrees.toFixed(0)}°`,
        confidence: 0.9,
      },
      now
    ),
  ];

  for (const nearby of telemetry.nearby) {
    const nearbyPosition = [nearby.position.x, nearby.position.y, nearby.position.z]
      .filter((value) => value !== undefined)
      .map((value) => value.toFixed(1))
      .join(", ");
    const distance = nearby.distanceMeters === undefined ? "" : `, ${nearby.distanceMeters.toFixed(1)} m away`;
    recorded.push(
      recordWorldObservation(
        {
          guildId: telemetry.guildId,
          channelId: telemetry.channelId,
          game: telemetry.game,
          source: "telemetry",
          kind: nearby.type === "vehicle" ? "ground-vehicle" : "obstacle",
          label: `${nearby.label ?? nearby.type} at (${nearbyPosition})${distance}`,
          confidence: 0.9,
        },
        now
      )
    );
  }
  return recorded.filter((observation): observation is WorldObservation => observation !== undefined);
}

function buildAdvisory(observation: CurrentWorldObservation): string {
  switch (observation.kind) {
    case "vehicle-state":
      return "Recent vehicle telemetry is available; confirm its freshness and game context before relying on it.";
    case "obstacle":
      return "Telemetry reported a nearby obstacle; confirm its current position in game.";
    case "air-contact":
      return "Possible air contact reported; check the current screen and ask a teammate to confirm. Identity and direction are unknown unless explicitly reported.";
    case "ground-vehicle":
      return "Possible vehicle cue; verify it in the current view before acting. Type, allegiance, and location may be unknown.";
    case "gunfire":
    case "explosion":
      return "Possible combat sound or visual cue; its source and location are not established. Verify in game or with the squad.";
    case "objective":
      return "An objective-related visual was reported; confirm the current objective and status in game.";
    case "warning":
      return "A possible warning cue was observed; check the game display for current status.";
    case "contact-callout":
      return `A teammate gave an unverified ${observation.affiliation} contact callout; confirm before relying on it.`;
  }
}

export function getWorldState(guildId: string, now = Date.now()): WorldState {
  const retained = (observationsByGuild.get(guildId) ?? []).filter(
    (observation) => Date.parse(observation.expiresAt) > now
  );
  if (retained.length) observationsByGuild.set(guildId, retained);
  else observationsByGuild.delete(guildId);

  const observations = retained
    .map((observation) => {
      const ageMs = Math.max(0, now - Date.parse(observation.observedAt));
      const relatedSources = new Set(
        retained
          .filter(
            (other) =>
              other.kind === observation.kind &&
              other.channelId === observation.channelId &&
              other.game === observation.game &&
              Math.abs(now - Date.parse(other.observedAt)) <= CORROBORATION_WINDOW_MS
          )
          .map((other) => other.source)
      );
      relatedSources.delete(observation.source);
      return {
        ...observation,
        ageSeconds: Math.floor(ageMs / 1000),
        freshness: Math.max(0, 1 - ageMs / RETENTION_MS[observation.source]),
        corroboratedBy: [...relatedSources],
      };
    })
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))
    .slice(0, 30);

  const seenKinds = new Set<WorldEventKind>();
  const advisories = observations.flatMap((observation) => {
    if (seenKinds.has(observation.kind)) return [];
    seenKinds.add(observation.kind);
    return [buildAdvisory(observation)];
  });
  return {
    observations,
    advisories: advisories.slice(0, 4),
    caveat:
      "Partial, short-lived observations only. Confidence values are rough, stale cues decay, and unobserved or hidden game state is unknown. All guidance is advisory; no game controls are issued.",
  };
}
