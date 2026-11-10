export type BattleStatus = "lobby" | "active" | "victory" | "defeat" | "cancelled";
export type CombatantType = "character" | "npc" | "vehicle" | "summon";
export type WeaponCategory = "heavy" | "area" | "trap" | "structure" | "utility" | "defense";
export type WeaponEffectKind = "direct" | "area" | "deployable" | "support";
export type DeployedObjectType = "mine" | "trap" | "turret" | "sensor" | "beacon" | "barrier";
export type DeployedObjectStatus = "arming" | "armed" | "triggered" | "disabled" | "expired" | "destroyed";
export type CombatStatusEffect =
  | "burning"
  | "poisoned"
  | "suppressed"
  | "stunned"
  | "shielded"
  | "hidden"
  | "marked"
  | "bleeding";

export interface GridPosition {
  x: number;
  y: number;
}

export interface WeaponTemplate {
  weaponKey: string;
  name: string;
  category: WeaponCategory;
  effectKind: WeaponEffectKind;
  damageMin: number;
  damageMax: number;
  rangeMin: number;
  rangeMax: number;
  areaRadius: number;
  cooldownTurns: number;
  ammoCapacity: number;
  rulesetVersion: string;
  enabled: boolean;
}

export interface CombatantState {
  combatantId: string;
  battleId: string;
  teamId: string;
  type: CombatantType;
  characterId?: string;
  templateKey?: string;
  hp: number;
  hpMax: number;
  armor: number;
  initiative: number;
  position?: GridPosition;
  active: boolean;
}

export interface DeployedObjectState {
  objectId: string;
  battleId: string;
  ownerCombatantId: string;
  weaponKey: string;
  rulesetVersion: string;
  type: DeployedObjectType;
  position: GridPosition;
  status: DeployedObjectStatus;
  armedAtTurn: number;
  expiresAtTurn?: number;
}

export type CombatCommand =
  | { type: "move"; actorId: string; to: GridPosition }
  | { type: "attack"; actorId: string; targetId: string; weaponKey: string }
  | { type: "deploy"; actorId: string; weaponKey: string; at: GridPosition }
  | { type: "ability"; actorId: string; abilityKey: string; targetId?: string }
  | { type: "defend"; actorId: string }
  | { type: "end_turn"; actorId: string };

export type TriggerEventType = "combatant.entered_tile" | "turn.started" | "combatant.attacked";
export type TriggerActorFilter = "any" | "ally" | "enemy";
export type TriggerEffectType = "apply_damage" | "apply_status" | "reveal_area" | "disable_object";

export interface CombatEventPayloads {
  "battle.started": { teamIds: string[] };
  "turn.started": { turnNumber: number; activeCombatantId: string };
  "combatant.spawned": { combatantId: string; teamId: string; position?: GridPosition };
  "combatant.moved": { combatantId: string; from: GridPosition; to: GridPosition };
  "ability.used": { actorId: string; abilityKey: string; targetIds: string[]; staminaCost: number };
  "attack.resolved": {
    attackerId: string;
    targetIds: string[];
    weaponKey: string;
    outcome: "hit" | "miss";
    ammoUsed: number;
    randomRolls: number[];
  };
  "damage.applied": {
    targetId: string;
    raw: number;
    absorbed: number;
    final: number;
    hpAfter: number;
  };
  "healing.applied": { targetId: string; amount: number; hpAfter: number };
  "status.applied": { targetId: string; effect: CombatStatusEffect; stacks: number; expiresAtTurn?: number };
  "status.expired": { targetId: string; effect: CombatStatusEffect };
  "object.deployed": {
    objectId: string;
    ownerId: string;
    weaponKey: string;
    type: DeployedObjectType;
    position: GridPosition;
  };
  "object.triggered": { objectId: string; triggeringCombatantId: string; effectType: TriggerEffectType };
  "object.disabled": { objectId: string; reason: "expired" | "destroyed" | "disarmed" };
  "combatant.defeated": { combatantId: string; defeatedBy?: string };
  "battle.ended": { outcome: "victory" | "defeat" | "cancelled"; winningTeamId?: string };
}

export type CombatEventType = keyof CombatEventPayloads;

interface CombatEventEnvelope<T extends CombatEventType> {
  battleId: string;
  sequenceNumber: string;
  eventId: string;
  commandId: string;
  turnNumber: number;
  actorCombatantId?: string;
  targetCombatantId?: string;
  eventType: T;
  payload: CombatEventPayloads[T];
  rulesetVersion: string;
  createdAt: string;
}

export type CombatEvent<T extends CombatEventType = CombatEventType> = T extends CombatEventType
  ? CombatEventEnvelope<T>
  : never;
