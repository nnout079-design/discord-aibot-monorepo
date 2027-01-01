export interface Point { x: number; y: number }
export type UnitKind = "infantry" | "vehicle";
export interface SimUnit { id: string; kind: UnitKind; position: Point }
interface RadioMessage {
  id: string;
  from: string;
  to: string;
  text: string;
  acknowledged: boolean;
}
type State = "proposed" | "accepted" | "moving" | "blocked" | "arrived" | "failed" | "cancelled";
interface Assignment { unitId: string; destination: Point; route: Point[] }
export interface SimOrder { id: string; state: State; createdAt: number; updatedAt: number; retries: number; reason?: string; assignments: Assignment[] }
const key = (point: Point): string => `${point.x},${point.y}`;
const distance = (a: Point, b: Point): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const terminal = (state: State): boolean => ["arrived", "failed", "cancelled"].includes(state);

export class SyntheticMap {
  private cells: string[][];
  private units: SimUnit[];
  private order?: SimOrder;
  private lastTick = -1;
  private radio: RadioMessage[] = [];

  constructor(rows: string[], units: SimUnit[]) {
    if (!rows.length || rows.length > 32 || !rows[0].length || rows[0].length > 32 || rows.some(row => row.length !== rows[0].length || /[^.#f]/.test(row))) throw new Error("Invalid synthetic map.");
    this.cells = rows.map(row => row.split(""));
    this.units = clone(units);
    if (!units.length || units.length > 12 || new Set(units.map(unit => unit.id)).size !== units.length || new Set(units.map(unit => key(unit.position))).size !== units.length || units.some(unit => !this.walkable(unit.position, unit.kind))) throw new Error("Invalid synthetic units.");
  }

  getMap(): string[] { return this.cells.map(row => row.join("")); }
  getOwnedUnits(): SimUnit[] { return clone(this.units); }
  status(): SimOrder | undefined { return this.order ? clone(this.order) : undefined; }

  transmit(id: string, from: string, to: string, text: string): RadioMessage {
    const sender = this.units.find(unit => unit.id === from);
    const receiver = this.units.find(unit => unit.id === to);
    if (!sender || !receiver || sender.kind === receiver.kind) {
      throw new Error("Choose one infantry unit and one vehicle from this sandbox.");
    }
    const message = text.replace(/\s+/g, " ").trim();
    if (!message || message.length > 200) throw new Error("Radio messages need 1–200 characters.");
    const existing = this.radio.find(entry => entry.id === id);
    if (existing) return { ...existing };
    const entry = { id, from, to, text: message, acknowledged: false };
    this.radio = [...this.radio, entry].slice(-30);
    return { ...entry };
  }

  acknowledge(id: string, recipient: string): RadioMessage {
    const entry = this.radio.find(message => message.id === id && message.to === recipient);
    if (!entry) throw new Error("Choose a message addressed to this unit from the recent radio log.");
    entry.acknowledged = true;
    return { ...entry };
  }

  radioLog(): RadioMessage[] {
    return this.radio.slice(-5).reverse().map(entry => ({ ...entry }));
  }

  private walkable(point: Point, kind: UnitKind): boolean {
    if (!Number.isInteger(point.x) || !Number.isInteger(point.y) || !["infantry", "vehicle"].includes(kind)) return false;
    const offsets = kind === "vehicle" ? [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] : [[0, 0]];
    return offsets.every(([x, y]) => {
      const cell = this.cells[point.y + y]?.[point.x + x];
      return cell === "." || (cell === "f" && kind === "infantry");
    });
  }

  route(start: Point, goal: Point, kind: UnitKind, occupied = new Set<string>()): Point[] | null {
    if (!this.walkable(start, kind) || !this.walkable(goal, kind) || occupied.has(key(goal))) return null;
    const queue = [start];
    const parents = new Map<string, Point | null>([[key(start), null]]);
    for (let index = 0; index < queue.length; index++) {
      const current = queue[index];
      if (key(current) === key(goal)) {
        const path: Point[] = [];
        let point: Point | null = current;
        while (point) { path.push({ ...point }); point = parents.get(key(point)) ?? null; }
        return path.reverse();
      }
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const next = { x: current.x + dx, y: current.y + dy };
        if (this.walkable(next, kind) && !parents.has(key(next)) && !occupied.has(key(next))) {
          parents.set(key(next), current);
          queue.push(next);
        }
      }
    }
    return null;
  }

  propose(id: string, target: Point, now = Date.now()): SimOrder {
    if (this.order?.id === id) return clone(this.order);
    if (this.order && !terminal(this.order.state)) throw new Error("Cancel or complete the existing order first.");
    if (!id || !this.walkable(target, "infantry")) throw new Error("Invalid destination.");
    const candidates = this.cells.flatMap((row, y) => row.map((_, x) => ({ x, y })))
      .filter(point => distance(point, target) <= 5).sort((a, b) => distance(a, target) - distance(b, target));
    const assignments: Assignment[] = [];
    for (const unit of this.units) {
      let selected: Assignment | undefined;
      for (const destination of candidates) {
        if (assignments.some(assignment => distance(assignment.destination, destination) < (unit.kind === "vehicle" || this.units.find(other => other.id === assignment.unitId)?.kind === "vehicle" ? 3 : 2))) continue;
        const route = this.route(unit.position, destination, unit.kind);
        if (route) { selected = { unitId: unit.id, destination, route }; break; }
      }
      if (!selected) throw new Error("No reachable separated destinations for all units.");
      assignments.push(selected);
    }
    this.order = { id, state: "proposed", createdAt: now, updatedAt: now, retries: 0, assignments };
    this.lastTick = -1;
    return clone(this.order);
  }

  private active(now: number): SimOrder {
    const order = this.order;
    if (!order || terminal(order.state)) throw new Error("No active synthetic order.");
    if (!Number.isFinite(now) || now < order.updatedAt) throw new Error("Invalid simulation time.");
    if (now - order.createdAt > 120000) {
      order.state = "failed";
      order.reason = "Simulation order expired after two minutes.";
      throw new Error(order.reason);
    }
    return order;
  }

  approve(now = Date.now()): SimOrder {
    const order = this.active(now);
    if (order.state !== "proposed") throw new Error("Order already accepted.");
    order.state = "accepted";
    order.updatedAt = now;
    return clone(order);
  }

  cancel(): SimOrder {
    if (!this.order || terminal(this.order.state)) throw new Error("No active synthetic order.");
    this.order.state = "cancelled";
    return clone(this.order);
  }

  setObstacle(point: Point, blocked: boolean): void {
    if (!Number.isInteger(point.x) || !Number.isInteger(point.y) || this.cells[point.y]?.[point.x] === undefined || this.units.some(unit => distance(unit.position, point) <= (unit.kind === "vehicle" ? 1 : 0))) throw new Error("Cannot edit this cell.");
    this.cells[point.y][point.x] = blocked ? "#" : ".";
  }

  step(now = Date.now(), simulateStall = false): SimOrder {
    const order = this.active(now);
    if (order.state === "proposed") throw new Error("Explicit approval required.");
    if (this.lastTick === now) return clone(order);
    this.lastTick = now;
    let moved = false;
    let blocked = false;
    for (const assignment of order.assignments) {
      const unit = this.units.find(candidate => candidate.id === assignment.unitId)!;
      if (key(unit.position) === key(assignment.destination)) continue;
      const occupied = new Set<string>();
      for (const other of this.units.filter(other => other.id !== unit.id)) {
        const radius = other.kind === "vehicle" || unit.kind === "vehicle" ? 2 : 0;
        for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
          if (Math.abs(dx) + Math.abs(dy) <= radius) occupied.add(key({ x: other.position.x + dx, y: other.position.y + dy }));
        }
      }
      const route = this.route(unit.position, assignment.destination, unit.kind, occupied);
      assignment.route = route ?? [];
      if (!route || route.length < 2 || simulateStall) { blocked = true; continue; }
      unit.position = { ...route[1] };
      moved = true;
    }
    order.updatedAt = now;
    if (order.assignments.every(assignment => key(this.units.find(unit => unit.id === assignment.unitId)!.position) === key(assignment.destination))) order.state = "arrived";
    else if (blocked) {
      order.state = "blocked";
      order.retries++;
      if (order.retries > 3) { order.state = "failed"; order.reason = "Blocked or stuck after three recovery attempts."; }
    } else if (moved) order.state = "moving";
    return clone(order);
  }
}

export function demoMap(): SyntheticMap {
  return new SyntheticMap([
    "............", "............", ".....#......", ".....#......",
    ".....#......", ".....f......", "............", "............",
    ".....#......", ".....#......", "............", "............",
  ], [
    { id: "infantry-a", kind: "infantry", position: { x: 1, y: 1 } },
    { id: "infantry-b", kind: "infantry", position: { x: 1, y: 4 } },
    { id: "vehicle-a", kind: "vehicle", position: { x: 1, y: 8 } },
  ]);
}
