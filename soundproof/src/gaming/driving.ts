export const DRIVING_GOAL_TYPES = ["follow", "race", "park", "assist"] as const;
export type DrivingGoalType = (typeof DRIVING_GOAL_TYPES)[number];

export function isDrivingGoalType(value: string): value is DrivingGoalType {
  return (DRIVING_GOAL_TYPES as readonly string[]).includes(value);
}

export interface DrivingGoal {
  guildId: string;
  channelId: string;
  requestedBy: string;
  game: string;
  goal: DrivingGoalType;
  target?: string;
  createdAt: string;
  expiresAt: string;
}

export interface DrivingPosition {
  x: number;
  y: number;
  z?: number;
}

export interface NearbyDrivingObject {
  type: "vehicle" | "obstacle";
  label?: string;
  position: DrivingPosition;
  distanceMeters?: number;
}

export interface DrivingTelemetry {
  guildId: string;
  channelId: string;
  game: string;
  observedAt: string;
  vehicle: {
    position: DrivingPosition;
    speedMetersPerSecond: number;
    headingDegrees: number;
  };
  nearby: NearbyDrivingObject[];
  track?: {
    name: string;
    segment?: string;
    lap?: number;
    totalLaps?: number;
    waypoints?: DrivingPosition[];
  };
}

export interface DrivingStatus {
  goal?: DrivingGoal;
  telemetry?: DrivingTelemetry;
}

export type DrivingTelemetryResult =
  | { ok: true; telemetry: DrivingTelemetry }
  | { ok: false; error: string };

const GOAL_TTL_MS = 30 * 60 * 1000;
const TELEMETRY_TTL_MS = 30 * 1000;
const MAX_NEARBY_OBJECTS = 50;
const MAX_COORDINATE = 10_000_000;

const goals = new Map<string, DrivingGoal>();
const telemetryByGuild = new Map<string, DrivingTelemetry>();

function boundedString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength;
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function parsePosition(value: unknown): DrivingPosition | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const position = value as Record<string, unknown>;
  if (
    !isFiniteInRange(position.x, -MAX_COORDINATE, MAX_COORDINATE) ||
    !isFiniteInRange(position.y, -MAX_COORDINATE, MAX_COORDINATE) ||
    (position.z !== undefined && !isFiniteInRange(position.z, -MAX_COORDINATE, MAX_COORDINATE))
  ) {
    return undefined;
  }
  const { x, y, z } = position;
  return {
    x,
    y,
    ...(z === undefined ? {} : { z }),
  };
}

export function setDrivingGoal(
  input: Omit<DrivingGoal, "createdAt" | "expiresAt">,
  now = Date.now()
): DrivingGoal {
  const target = input.target?.trim();
  const goal: DrivingGoal = {
    ...input,
    game: input.game.trim().slice(0, 80) || "unknown",
    ...(target ? { target: target.slice(0, 80) } : {}),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + GOAL_TTL_MS).toISOString(),
  };
  goals.set(input.guildId, goal);
  return goal;
}

export function clearDrivingGoal(guildId: string): void {
  goals.delete(guildId);
}

export function recordDrivingTelemetry(input: unknown, now = Date.now()): DrivingTelemetryResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "request body must be an object" };
  }

  const body = input as Record<string, unknown>;
  if (!boundedString(body.guildId, 100) || !boundedString(body.channelId, 100) || !boundedString(body.game, 80)) {
    return { ok: false, error: "guildId, channelId, and game are required strings" };
  }

  const vehicle = body.vehicle;
  if (!vehicle || typeof vehicle !== "object" || Array.isArray(vehicle)) {
    return { ok: false, error: "vehicle state is required" };
  }
  const vehicleState = vehicle as Record<string, unknown>;
  const position = parsePosition(vehicleState.position);
  if (!position) {
    return { ok: false, error: "vehicle.position must contain finite x and y coordinates" };
  }
  if (!isFiniteInRange(vehicleState.speedMetersPerSecond, 0, 300)) {
    return { ok: false, error: "vehicle.speedMetersPerSecond must be between 0 and 300" };
  }
  if (!isFiniteInRange(vehicleState.headingDegrees, 0, 360)) {
    return { ok: false, error: "vehicle.headingDegrees must be between 0 and 360" };
  }

  if (!Array.isArray(body.nearby) || body.nearby.length > MAX_NEARBY_OBJECTS) {
    return { ok: false, error: `nearby must be an array of at most ${MAX_NEARBY_OBJECTS} objects` };
  }

  const nearby: NearbyDrivingObject[] = [];
  for (const item of body.nearby) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "each nearby object must be an object" };
    }
    const object = item as Record<string, unknown>;
    const objectPosition = parsePosition(object.position);
    const label = object.label;
    const distanceMeters = object.distanceMeters;
    if ((object.type !== "vehicle" && object.type !== "obstacle") || !objectPosition) {
      return { ok: false, error: "nearby objects require a valid type and position" };
    }
    if (label !== undefined && !boundedString(label, 80)) {
      return { ok: false, error: "nearby object labels must be non-empty strings up to 80 characters" };
    }
    if (distanceMeters !== undefined && !isFiniteInRange(distanceMeters, 0, MAX_COORDINATE)) {
      return { ok: false, error: "nearby object distanceMeters must be a non-negative finite number" };
    }
    nearby.push({
      type: object.type,
      ...(label === undefined ? {} : { label: label.trim() }),
      position: objectPosition,
      ...(distanceMeters === undefined ? {} : { distanceMeters }),
    });
  }

  let track: DrivingTelemetry["track"];
  if (body.track !== undefined) {
    if (!body.track || typeof body.track !== "object" || Array.isArray(body.track)) {
      return { ok: false, error: "track must be an object" };
    }
    const rawTrack = body.track as Record<string, unknown>;
    const segment = rawTrack.segment;
    const lap = rawTrack.lap;
    const totalLaps = rawTrack.totalLaps;
    if (!boundedString(rawTrack.name, 80)) {
      return { ok: false, error: "track.name must be a non-empty string up to 80 characters" };
    }
    if (rawTrack.waypoints !== undefined && (!Array.isArray(rawTrack.waypoints) || rawTrack.waypoints.length > 256)) {
      return { ok: false, error: "track.waypoints must contain at most 256 positions" };
    }
    if (
      (segment !== undefined && !boundedString(segment, 80)) ||
      (lap !== undefined && !isFiniteInRange(lap, 0, 100_000)) ||
      (totalLaps !== undefined && !isFiniteInRange(totalLaps, 1, 100_000)) ||
      (typeof lap === "number" && !Number.isInteger(lap)) ||
      (typeof totalLaps === "number" && !Number.isInteger(totalLaps))
    ) {
      return { ok: false, error: "track segment and lap fields are invalid" };
    }
    let waypoints: DrivingPosition[] | undefined;
    if (Array.isArray(rawTrack.waypoints)) {
      waypoints = [];
      for (const rawWaypoint of rawTrack.waypoints) {
        const waypoint = parsePosition(rawWaypoint);
        if (!waypoint) return { ok: false, error: "each track waypoint must contain finite x and y coordinates" };
        waypoints.push(waypoint);
      }
    }
    track = {
      name: rawTrack.name.trim(),
      ...(segment === undefined ? {} : { segment: segment.trim() }),
      ...(lap === undefined ? {} : { lap }),
      ...(totalLaps === undefined ? {} : { totalLaps }),
      ...(waypoints === undefined ? {} : { waypoints }),
    };
  }

  const telemetry: DrivingTelemetry = {
    guildId: body.guildId,
    channelId: body.channelId,
    game: body.game.trim(),
    observedAt: new Date(now).toISOString(),
    vehicle: {
      position,
      speedMetersPerSecond: vehicleState.speedMetersPerSecond,
      headingDegrees: vehicleState.headingDegrees,
    },
    nearby,
    ...(track ? { track } : {}),
  };
  telemetryByGuild.set(telemetry.guildId, telemetry);
  return { ok: true, telemetry };
}

export function getDrivingStatus(guildId: string, now = Date.now()): DrivingStatus {
  const goal = goals.get(guildId);
  const telemetry = telemetryByGuild.get(guildId);
  const activeGoal =
    goal && Date.parse(goal.expiresAt) > now
      ? goal
      : undefined;
  const freshTelemetry =
    telemetry && now - Date.parse(telemetry.observedAt) <= TELEMETRY_TTL_MS
      ? telemetry
      : undefined;

  if (!activeGoal) goals.delete(guildId);
  if (!freshTelemetry) telemetryByGuild.delete(guildId);
  return {
    ...(activeGoal ? { goal: activeGoal } : {}),
    ...(freshTelemetry ? { telemetry: freshTelemetry } : {}),
  };
}
