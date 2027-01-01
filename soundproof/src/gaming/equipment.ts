export const RELOAD_STATE_TTL = 5000;

export interface ReloadObservation {
  weaponId: string;
  state: "ready" | "reloading" | "interrupted" | "unknown";
  source: "game-api" | "hud" | "player-report";
  confidence: number;
  observedAt: number;
}

export interface EquipmentObservation {
  equipped: string;
  targetTag?: string;
  busy: "none" | "reloading" | "healing" | "switching" | "unknown";
  inventory: { id: string; loadedAmmo?: number; reserveAmmo?: number; usable?: boolean; tags: string[] }[];
  keepCurrent: boolean;
  preferred?: string;
  switchCost?: number;
  reload?: ReloadObservation;
}
export interface EquipmentAdvice {
  recommended?: string;
  readiness: "ready" | "empty" | "reloading" | "blocked" | "unknown";
  reason: string;
}

export function equipmentAdvice(input: EquipmentObservation, now = Date.now()): EquipmentAdvice {
  const current = input.inventory.find(item => item.id === input.equipped);
  if (!current) return { readiness: "unknown", reason: "Equipped item was not confirmed in the observed inventory." };
  const keep = (readiness: EquipmentAdvice["readiness"], reason: string) => ({ recommended: current.id, readiness, reason });
  const reload = input.reload;
  if (!reload || reload.weaponId !== current.id || !Number.isFinite(now) || !Number.isFinite(reload.observedAt) || reload.observedAt > now || now - reload.observedAt > RELOAD_STATE_TTL || !Number.isFinite(reload.confidence) || reload.confidence < 0.9 || reload.confidence > 1 || !["game-api", "hud"].includes(reload.source)) return keep("unknown", "Reload/readiness observation is missing, stale, uncertain, or belongs to another weapon. Verify in game; no timing assumption is made.");
  if (reload.state === "reloading" || input.busy === "reloading") return keep("reloading", "Reload reported in progress. Do not interrupt; wait for a fresh game-specific readiness observation, not a timer.");
  if (reload.state !== "ready" || input.busy !== "none") return keep("blocked", "Readiness is interrupted or unknown, or another action is active. No switch suggested.");
  if (current.loadedAmmo === undefined || current.usable === undefined) return keep("unknown", "Loaded magazine count or equipment usability is unknown; reserve ammunition is not a loaded magazine.");
  const readiness = current.loadedAmmo > 0 && current.usable ? "ready" : "empty";
  if (input.keepCurrent) return keep(readiness, "Player selected keep-current equipment.");
  if (!input.targetTag) return keep(readiness, "Target category is unknown; verify the game state.");
  const suitable = input.inventory.filter(item => item.usable === true && (item.loadedAmmo ?? 0) > 0 && item.tags.includes(input.targetTag!));
  if (current.loadedAmmo > 0 && current.usable && current.tags.includes(input.targetTag)) return keep(readiness, "Current equipment is usable and matches the reported game-defined category.");
  const candidate = input.preferred ? suitable.find(item => item.id === input.preferred) : suitable[0];
  if (!candidate) return keep(readiness, "No observed loaded, usable equipment matches the category and player preference. Check game-specific reload availability manually.");
  if (input.switchCost === undefined || !Number.isFinite(input.switchCost) || input.switchCost < 0 || input.switchCost >= 1) return keep(readiness, "Reported switching cost is unknown or outweighs the binary suitability improvement.");
  return { recommended: candidate.id, readiness, reason: "Observed inventory has a loaded, usable item matching the reported game-defined category. Consider changing manually; no switch or reload was issued or confirmed." };
}
