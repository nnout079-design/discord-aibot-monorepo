import { EquipmentAdvice, EquipmentObservation, RELOAD_STATE_TTL, equipmentAdvice } from "../gaming/equipment";

export interface StreamScope { guildId: string; channelId: string; game: string; match: string }
export interface StreamObservation extends StreamScope {
  id: string;
  observedAt: number;
  source: "game-api" | "frame" | "player-report";
  confidence: number;
  optIn: true;
  summary?: string;
  flight?: { fuelPercent?: number; ammoPercent?: number; warning?: boolean };
  base?: { healthPercent: number };
  stuck?: boolean;
  equipment?: EquipmentObservation;
}
export interface StreamAdvice {
  priorities: { layer: "command" | "flight" | "unit"; text: string }[];
  equipment?: EquipmentAdvice & { equipped: string };
  caveat: string;
}
export const STREAM_OBSERVATION_TTL = 30000;
const identifier = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const percent = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function streamScopeKey(scope: StreamScope): string {
  if (![scope.guildId, scope.channelId, scope.game, scope.match].every(identifier)) throw new Error("Invalid stream scope.");
  return JSON.stringify([scope.guildId, scope.channelId, scope.game.toLowerCase(), scope.match.toLowerCase()]);
}

export function parseStreamObservation(input: unknown, now = Date.now()): StreamObservation {
  if (!record(input)) throw new Error("Expected an observation object.");
  const { guildId, channelId, game, match, id, source, confidence, observedAt } = input;
  if (![guildId, channelId, game, match, id].every(identifier)) throw new Error("Invalid observation identifiers.");
  if (input.optIn !== true || !["game-api", "frame", "player-report"].includes(String(source))) throw new Error("Opted-in game observations only; raw voice is unsupported.");
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error("Invalid confidence.");
  if (typeof observedAt !== "number" || !Number.isFinite(observedAt) || observedAt > now || now - observedAt > STREAM_OBSERVATION_TTL) throw new Error("Observation is stale or future-dated.");
  const output: StreamObservation = { guildId: guildId as string, channelId: channelId as string, game: (game as string).toLowerCase(), match: (match as string).toLowerCase(), id: id as string, source: source as StreamObservation["source"], confidence, observedAt, optIn: true };
  if (input.summary !== undefined) {
    if (typeof input.summary !== "string" || input.summary.length > 500) throw new Error("Summary must be at most 500 characters.");
    output.summary = input.summary;
  }
  if (input.flight !== undefined) {
    if (!record(input.flight)) throw new Error("Invalid flight observation.");
    const { fuelPercent, ammoPercent, warning } = input.flight;
    if ((fuelPercent !== undefined && !percent(fuelPercent)) || (ammoPercent !== undefined && !percent(ammoPercent)) || (warning !== undefined && typeof warning !== "boolean")) throw new Error("Invalid flight values.");
    output.flight = { fuelPercent: fuelPercent as number | undefined, ammoPercent: ammoPercent as number | undefined, warning: warning as boolean | undefined };
  }
  if (input.base !== undefined) {
    if (!record(input.base) || !percent(input.base.healthPercent)) throw new Error("Invalid base health.");
    output.base = { healthPercent: input.base.healthPercent };
  }
  if (input.stuck !== undefined) {
    if (typeof input.stuck !== "boolean") throw new Error("Invalid stuck-state report.");
    output.stuck = input.stuck;
  }
  if (input.equipment !== undefined) {
    const equipment = input.equipment;
    if (!record(equipment) || !identifier(equipment.equipped) || !Array.isArray(equipment.inventory) || equipment.inventory.length > 20 || typeof equipment.keepCurrent !== "boolean" || !["none", "reloading", "healing", "switching", "unknown"].includes(String(equipment.busy))) throw new Error("Invalid equipment observation.");
    if ((equipment.targetTag !== undefined && !identifier(equipment.targetTag)) || (equipment.preferred !== undefined && !identifier(equipment.preferred)) || (equipment.switchCost !== undefined && (typeof equipment.switchCost !== "number" || !Number.isFinite(equipment.switchCost) || equipment.switchCost < 0 || equipment.switchCost > 1))) throw new Error("Invalid equipment context.");
    const inventory = equipment.inventory.map(item => {
      if (!record(item) || !identifier(item.id) || !Array.isArray(item.tags) || item.tags.length > 10 || !item.tags.every(identifier)) throw new Error("Invalid inventory item.");
      for (const amount of [item.loadedAmmo, item.reserveAmmo]) if (amount !== undefined && (!Number.isInteger(amount) || (amount as number) < 0 || (amount as number) > 100000)) throw new Error("Invalid ammunition count.");
      if (item.usable !== undefined && typeof item.usable !== "boolean") throw new Error("Invalid equipment usability.");
      if (item.ammo !== undefined) throw new Error("Ambiguous ammo field: supply loadedAmmo and reserveAmmo separately.");
      return { id: item.id, loadedAmmo: item.loadedAmmo as number | undefined, reserveAmmo: item.reserveAmmo as number | undefined, usable: item.usable as boolean | undefined, tags: [...item.tags] as string[] };
    });
    if (new Set(inventory.map(item => item.id)).size !== inventory.length) throw new Error("Duplicate inventory IDs.");
    let reload: EquipmentObservation["reload"];
    if (equipment.reload !== undefined) {
      const value = equipment.reload;
      if (!record(value) || !identifier(value.weaponId) || !["ready", "reloading", "interrupted", "unknown"].includes(String(value.state)) || !["game-api", "hud", "player-report"].includes(String(value.source)) || typeof value.confidence !== "number" || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1 || typeof value.observedAt !== "number" || !Number.isFinite(value.observedAt) || value.observedAt > observedAt) throw new Error("Invalid reload observation.");
      reload = { weaponId: value.weaponId, state: value.state as NonNullable<EquipmentObservation["reload"]>["state"], source: value.source as NonNullable<EquipmentObservation["reload"]>["source"], confidence: value.confidence, observedAt: value.observedAt };
    }
    output.equipment = { equipped: equipment.equipped, inventory, reload, keepCurrent: equipment.keepCurrent, busy: equipment.busy as EquipmentObservation["busy"], targetTag: equipment.targetTag as string | undefined, preferred: equipment.preferred as string | undefined, switchCost: equipment.switchCost as number | undefined };
  }
  return output;
}

export interface AdviceDoctrine { minConfidence: number; lowFuelPercent: number; lowBaseHealthPercent: number; equipmentCooldownMs: number }
export const DEFAULT_ADVICE_DOCTRINE: Readonly<AdviceDoctrine> = Object.freeze({ minConfidence: 0.75, lowFuelPercent: 20, lowBaseHealthPercent: 35, equipmentCooldownMs: 20000 });

export function localStreamAdvice(event: StreamObservation, doctrine: AdviceDoctrine = DEFAULT_ADVICE_DOCTRINE, now = Date.now()): StreamAdvice {
  const result: StreamAdvice = { priorities: [], caveat: "Advisory only, based on unverified supplied game observations. No orders, equipment changes, flight inputs, hidden contacts, or safe routes were confirmed." };
  if (event.confidence < doctrine.minConfidence) {
    result.priorities.push({ layer: "command", text: "Low-confidence observation: verify the HUD or game API before making decisions." });
    return result;
  }
  if (event.base && event.base.healthPercent <= doctrine.lowBaseHealthPercent) result.priorities.push({ layer: "command", text: "Reported base health is low; review repair resources and the current objective in game." });
  if (event.flight?.warning) result.priorities.push({ layer: "flight", text: "A flight warning was reported; verify the actual in-game warning before continuing." });
  if (event.flight?.fuelPercent !== undefined && event.flight.fuelPercent <= doctrine.lowFuelPercent) result.priorities.push({ layer: "flight", text: "Reported fuel is low; check remaining endurance and game-supported refuelling options. No route safety is known." });
  if (event.flight?.ammoPercent === 0) result.priorities.push({ layer: "flight", text: "Reported aircraft ammunition is empty; check in-game resupply availability." });
  if (event.stuck) result.priorities.push({ layer: "unit", text: "A stuck unit was reported; verify its position and request a reachable game-engine path. No movement command was sent." });
  if (event.equipment) result.equipment = { equipped: event.equipment.equipped, ...equipmentAdvice(event.equipment, now) };
  if (!result.priorities.length) result.priorities.push({ layer: "command", text: "No configured warning matched the supplied facts; this does not establish that the situation is safe." });
  return result;
}

interface Session {
  latest: StreamObservation;
  seen: string[];
  result?: StreamAdvice;
  state: "queued" | "ready" | "unavailable";
  lastEquipmentSuggestionAt?: number;
}
export type StreamPlanner = (event: StreamObservation) => Promise<StreamAdvice>;

export class StreamAdvisor {
  private sessions = new Map<string, Session>();
  private pending = new Map<string, StreamObservation>();
  private running = new Set<string>();
  private scheduled = false;
  private waiters: (() => void)[] = [];
  private counts = { processed: 0, discarded: 0, failed: 0 };
  private doctrine: AdviceDoctrine;

  constructor(private planner?: StreamPlanner, doctrine: AdviceDoctrine = DEFAULT_ADVICE_DOCTRINE, private clock = Date.now) {
    if (!Number.isFinite(doctrine.minConfidence) || doctrine.minConfidence < 0 || doctrine.minConfidence > 1 || !percent(doctrine.lowFuelPercent) || !percent(doctrine.lowBaseHealthPercent) || !Number.isFinite(doctrine.equipmentCooldownMs) || doctrine.equipmentCooldownMs < 0 || doctrine.equipmentCooldownMs > 300000) throw new Error("Invalid advice doctrine.");
    this.doctrine = { ...doctrine };
  }

  private evaluate(input: unknown) {
    const now = this.clock();
    const event = parseStreamObservation(input, now);
    const key = streamScopeKey(event);
    for (const [scope, session] of this.sessions) if (now - session.latest.observedAt > 300000) { this.sessions.delete(scope); this.pending.delete(scope); }
    const previous = this.sessions.get(key);
    if (previous?.seen.includes(event.id)) return { event, key, previous, reason: "duplicate" };
    if (previous && event.observedAt <= previous.latest.observedAt) return { event, key, previous, reason: "out-of-order" };
    if (!previous && this.sessions.size >= 100) throw new Error("Advice capacity reached.");
    return { event, key, previous };
  }

  preview(input: unknown): { event: StreamObservation; reason?: string } {
    const { event, reason } = this.evaluate(input);
    return { event, reason };
  }

  enqueue(input: unknown): { accepted: boolean; reason?: string } {
    const { event, key, previous, reason } = this.evaluate(input);
    if (reason) return { accepted: false, reason };
    this.sessions.set(key, { latest: event, seen: [...(previous?.seen ?? []), event.id].slice(-20), state: "queued", lastEquipmentSuggestionAt: previous?.lastEquipmentSuggestionAt });
    this.pending.set(key, event);
    this.schedule();
    return { accepted: true };
  }

  read(scope: StreamScope): { state: "missing" | "stale" | Session["state"]; observation?: StreamObservation; advice?: StreamAdvice } {
    const session = this.sessions.get(streamScopeKey(scope));
    if (!session) return { state: "missing" };
    if (this.clock() - session.latest.observedAt > STREAM_OBSERVATION_TTL) return { state: "stale" };
    const result = clone({ state: session.state, observation: session.latest, advice: session.result });
    const equipment = session.latest.equipment;
    if (result.advice?.equipment && equipment?.reload && this.clock() - equipment.reload.observedAt > RELOAD_STATE_TTL) result.advice.equipment = { equipped: equipment.equipped, ...equipmentAdvice(equipment, this.clock()) };
    return result;
  }

  stop(scope: StreamScope): void {
    const key = streamScopeKey(scope);
    this.sessions.delete(key);
    this.pending.delete(key);
  }

  metrics() { return { ...this.counts, sessions: this.sessions.size, queued: this.pending.size, inFlight: this.running.size }; }

  idle(): Promise<void> {
    return this.running.size || this.pending.size ? new Promise(resolve => this.waiters.push(resolve)) : Promise.resolve();
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    setImmediate(() => { this.scheduled = false; this.drain(); });
  }

  private drain(): void {
    while (this.running.size < 2) {
      const next = [...this.pending.entries()].find(([key]) => !this.running.has(key));
      if (!next) break;
      const [key, event] = next;
      this.pending.delete(key);
      const session = this.sessions.get(key);
      if (!session || this.clock() - event.observedAt > STREAM_OBSERVATION_TTL) {
        this.counts.discarded++;
        continue;
      }
      this.running.add(key);
      void Promise.resolve().then(() => this.planner ? this.planner(clone(event)) : localStreamAdvice(event, this.doctrine, this.clock())).then(result => {
        if (this.sessions.get(key) !== session || this.clock() - event.observedAt > STREAM_OBSERVATION_TTL) { this.counts.discarded++; return; }
        if (result.equipment?.recommended && result.equipment.recommended !== result.equipment.equipped) {
          if (session.lastEquipmentSuggestionAt !== undefined && this.clock() - session.lastEquipmentSuggestionAt < this.doctrine.equipmentCooldownMs) result.equipment = { equipped: result.equipment.equipped, recommended: result.equipment.equipped, readiness: result.equipment.readiness, reason: "Equipment suggestion cooldown; verify current equipment manually." };
          else session.lastEquipmentSuggestionAt = this.clock();
        }
        session.result = clone(result);
        session.state = "ready";
        this.counts.processed++;
      }).catch(() => {
        this.counts.failed++;
        if (this.sessions.get(key) === session) session.state = "unavailable";
      }).finally(() => { this.running.delete(key); this.schedule(); });
    }
    if (!this.running.size && !this.pending.size) for (const resolve of this.waiters.splice(0)) resolve();
  }
}

export const streamAdvisor = new StreamAdvisor();
