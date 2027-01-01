export type VehicleRole = "infantry" | "driver";
export type VehicleSignal = "go" | "stop" | "left" | "right" | "forward" | "reverse" | "slow" | "hold" | "rally";
export type SignalState = "pending" | "acknowledged" | "cancelled" | "superseded";
export interface VehicleInstruction {
  id: string; vehicle: string; signal: VehicleSignal | "emergency-stop"; emergency: boolean;
  from: string; driver: string; marker?: { x: number; y: number };
  state: SignalState; createdAt: number; closedAt?: number;
}
interface Vehicle { driver?: string; instruction?: VehicleInstruction }
interface Crew { infantry: Set<string>; vehicles: Map<string, Vehicle> }

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const pending = (instruction?: VehicleInstruction) => instruction?.state === "pending";
const vehiclePattern = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

export class VehicleSignals {
  private crews = new Map<string, { crew: Crew; touchedAt: number }>();
  constructor(private now = () => Date.now()) {}

  join(scope: string, user: string, role: VehicleRole, vehicle = "vehicle-a"): string {
    const crew = this.crew(scope);
    if (role === "driver") {
      if ([...crew.crew.vehicles.values()].some(candidate => candidate.driver === user)) throw new Error("Leave your current vehicle before driving another.");
      const target = this.vehicle(crew.crew, vehicle);
      if (target.driver && target.driver !== user) throw new Error("Another driver is assigned to this vehicle.");
      target.driver = user;
      crew.crew.infantry.delete(user);
      return `You are assigned as the driver of ${this.name(vehicle)}.`;
    }
    if ([...crew.crew.vehicles.values()].some(candidate => candidate.driver === user)) throw new Error("Leave the driver role before joining infantry.");
    crew.crew.infantry.add(user);
    return "You joined as infantry for this match channel.";
  }

  leave(scope: string, user: string): string {
    const crew = this.crew(scope);
    for (const vehicle of crew.crew.vehicles.values()) {
      if (vehicle.driver === user) {
        if (pending(vehicle.instruction)) { vehicle.instruction!.state = "cancelled"; vehicle.instruction!.closedAt = this.now(); }
        vehicle.driver = undefined;
      }
    }
    crew.crew.infantry.delete(user);
    return "Vehicle signaling role removed.";
  }

  signal(scope: string, user: string, id: string, vehicleName: string, signal: VehicleInstruction["signal"], marker?: { x: number; y: number }): VehicleInstruction {
    const crew = this.crew(scope);
    if (!crew.crew.infantry.has(user)) throw new Error("Only joined infantry can send vehicle instructions.");
    const vehicle = this.vehicle(crew.crew, vehicleName);
    if (!vehicle.driver) throw new Error("No driver is assigned to that vehicle.");
    const emergency = signal === "emergency-stop";
    const current = vehicle.instruction;
    if (pending(current)) {
      if (!emergency || current!.emergency) throw new Error("Cancel or acknowledge the current vehicle instruction first.");
      current!.state = "superseded";
      current!.closedAt = this.now();
    }
    if (signal === "rally" && !marker) throw new Error("Rally requires a map marker.");
    if (marker && (!Number.isInteger(marker.x) || !Number.isInteger(marker.y) || marker.x < 0 || marker.x > 99 || marker.y < 0 || marker.y > 99)) throw new Error("Invalid map marker.");
    vehicle.instruction = { id, vehicle: this.name(vehicleName), signal, emergency, from: user, driver: vehicle.driver, marker: marker ? clone(marker) : undefined, state: "pending", createdAt: this.now() };
    return clone(vehicle.instruction);
  }

  acknowledge(scope: string, driver: string, vehicleName?: string): VehicleInstruction {
    const crew = this.crew(scope);
    const vehicle = this.driverVehicle(crew.crew, driver, vehicleName);
    const instruction = this.activeInstruction(vehicle);
    instruction.state = "acknowledged";
    instruction.closedAt = this.now();
    return clone(instruction);
  }

  cancel(scope: string, user: string, vehicleName?: string): VehicleInstruction {
    const crew = this.crew(scope);
    const candidates = this.vehicleCandidates(crew.crew, vehicleName);
    const matches = candidates.filter(vehicle => pending(vehicle.instruction) && (vehicle.instruction!.from === user || vehicle.driver === user));
    if (matches.length !== 1) throw new Error(matches.length ? "Choose the specific vehicle instruction to cancel." : "Only the sender or its driver can cancel a pending instruction.");
    const instruction = matches[0].instruction!;
    instruction.state = "cancelled";
    instruction.closedAt = this.now();
    return clone(instruction);
  }

  status(scope: string): { infantry: number; vehicles: Array<{ vehicle: string; driverAssigned: boolean; instruction?: VehicleInstruction }> } {
    const crew = this.crew(scope).crew;
    return {
      infantry: crew.infantry.size,
      vehicles: [...crew.vehicles].map(([vehicle, entry]) => ({ vehicle, driverAssigned: Boolean(entry.driver), instruction: entry.instruction ? clone(entry.instruction) : undefined })),
    };
  }

  private crew(scope: string): { crew: Crew; touchedAt: number } {
    const now = this.now();
    if (!scope || scope.length > 256) throw new Error("Invalid signaling scope.");
    for (const [key, entry] of this.crews) if (now - entry.touchedAt > 600000) this.crews.delete(key);
    let entry = this.crews.get(scope);
    if (!entry) {
      if (this.crews.size >= 200) throw new Error("Vehicle signaling capacity reached.");
      entry = { crew: { infantry: new Set(), vehicles: new Map() }, touchedAt: now };
      this.crews.set(scope, entry);
    }
    entry.touchedAt = now;
    for (const vehicle of entry.crew.vehicles.values()) this.expire(vehicle);
    return entry;
  }

  private vehicle(crew: Crew, name: string): Vehicle {
    const normalized = this.name(name);
    let vehicle = crew.vehicles.get(normalized);
    if (!vehicle) {
      if (crew.vehicles.size >= 8) throw new Error("This match channel already tracks eight vehicles.");
      vehicle = {};
      crew.vehicles.set(normalized, vehicle);
    }
    return vehicle;
  }

  private driverVehicle(crew: Crew, driver: string, name?: string): Vehicle {
    const matches = this.vehicleCandidates(crew, name).filter(vehicle => vehicle.driver === driver);
    if (matches.length !== 1) throw new Error(matches.length ? "Choose the specific vehicle to acknowledge." : "Only its assigned driver can acknowledge a vehicle instruction.");
    return matches[0];
  }

  private vehicleCandidates(crew: Crew, name?: string): Vehicle[] {
    if (name) return [this.vehicle(crew, name)];
    return [...crew.vehicles.values()];
  }

  private name(value: string): string {
    const normalized = value.trim().toLowerCase();
    if (!vehiclePattern.test(normalized)) throw new Error("Use a vehicle identifier of up to 32 letters, numbers, hyphens, or underscores.");
    return normalized;
  }

  private expire(vehicle: Vehicle): void {
    const instruction = vehicle.instruction;
    if (pending(instruction) && this.now() - instruction!.createdAt > 120000) {
      instruction!.state = "cancelled";
      instruction!.closedAt = this.now();
    }
  }

  private activeInstruction(vehicle: Vehicle): VehicleInstruction {
    this.expire(vehicle);
    const instruction = vehicle.instruction;
    if (!pending(instruction)) throw new Error("No pending vehicle instruction.");
    return instruction!;
  }
}
