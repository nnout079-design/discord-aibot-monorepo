import { test } from "node:test";
import assert from "node:assert/strict";
import { equipmentAdvice, EquipmentObservation } from "./equipment";

const observation = (): EquipmentObservation => ({
  equipped: "pulse", targetTag: "heavy", busy: "none", keepCurrent: false, switchCost: 0.2,
  reload: { weaponId: "pulse", state: "ready", source: "game-api", confidence: 1, observedAt: 1000 },
  inventory: [{ id: "pulse", loadedAmmo: 10, reserveAmmo: 20, usable: true, tags: ["light"] }, { id: "arc", loadedAmmo: 5, usable: true, tags: ["heavy"] }],
});

test("stream equipment advice only recommends an observed owned loaded usable item", () => {
  const input = observation();
  assert.equal(equipmentAdvice(input, 1001).recommended, "arc");
  assert.equal(input.equipped, "pulse");
  input.inventory[1].loadedAmmo = 0;
  assert.equal(equipmentAdvice(input, 1001).recommended, "pulse");
  input.inventory.pop();
  assert.equal(equipmentAdvice(input, 1001).recommended, "pulse");
});

test("reload, healing, switch-in-progress, and keep-current overrides suppress switches", () => {
  for (const busy of ["reloading", "healing", "switching", "unknown"] as const) {
    assert.equal(equipmentAdvice({ ...observation(), busy }, 1001).recommended, "pulse");
  }
  assert.equal(equipmentAdvice({ ...observation(), keepCurrent: true }, 1001).recommended, "pulse");
});

test("unknown target or missing equipped item cannot trigger confident advice", () => {
  assert.equal(equipmentAdvice({ ...observation(), targetTag: undefined }, 1001).recommended, "pulse");
  assert.equal(equipmentAdvice({ ...observation(), equipped: "unseen" }, 1001).recommended, undefined);
});

test("equally suitable equipment is not switched and preferences do not invent inventory", () => {
  const input = observation();
  input.inventory[0].tags = ["heavy"];
  assert.equal(equipmentAdvice(input, 1001).recommended, "pulse");
  assert.equal(equipmentAdvice({ ...observation(), preferred: "missing" }, 1001).recommended, "pulse");
  assert.equal(equipmentAdvice({ ...observation(), preferred: "pulse" }, 1001).recommended, "pulse");
});

test("unknown or high switch cost prevents a recommendation and state is never mutated", () => {
  for (const switchCost of [undefined, 1, NaN]) {
    const input = { ...observation(), switchCost };
    const before = JSON.stringify(input);
    assert.equal(equipmentAdvice(input, 1001).recommended, "pulse");
    assert.equal(JSON.stringify(input), before);
  }
});

test("missing, stale, future, wrong-weapon, or uncertain reload observations fail closed", () => {
  const base = observation();
  for (const reload of [undefined, { ...base.reload!, observedAt: -5000 }, { ...base.reload!, observedAt: 2000 }, { ...base.reload!, weaponId: "other" }, { ...base.reload!, confidence: 0.5 }, { ...base.reload!, source: "player-report" as const }]) {
    const advice = equipmentAdvice({ ...base, reload }, 1001);
    assert.equal(advice.recommended, "pulse");
    assert.equal(advice.readiness, "unknown");
  }
});

test("a reload never completes by elapsed time or by an ammo counter alone", () => {
  const input = observation();
  input.reload!.state = "reloading";
  assert.equal(equipmentAdvice(input, 1001).readiness, "reloading");
  assert.equal(equipmentAdvice(input, 3000).readiness, "reloading");
  assert.equal(equipmentAdvice(input, 7000).readiness, "unknown");
  assert.equal(equipmentAdvice(input, 7000).recommended, "pulse");
  input.reload!.state = "ready";
  input.reload!.observedAt = 7001;
  assert.equal(equipmentAdvice(input, 7002).recommended, "arc");
});

test("interrupted reloads and contradictory action state suppress switching", () => {
  const input = observation();
  input.reload!.state = "interrupted";
  assert.equal(equipmentAdvice(input, 1001).readiness, "blocked");
  input.reload!.state = "ready";
  input.busy = "reloading";
  assert.equal(equipmentAdvice(input, 1001).readiness, "reloading");
});

test("reserve ammunition is not counted as loaded and unknown candidates are unusable", () => {
  const input = observation();
  input.inventory[1].loadedAmmo = 0;
  input.inventory[1].reserveAmmo = 999;
  assert.equal(equipmentAdvice(input, 1001).recommended, "pulse");
  input.inventory[1].loadedAmmo = 10;
  input.inventory[1].usable = undefined;
  assert.equal(equipmentAdvice(input, 1001).recommended, "pulse");
  input.inventory[0].loadedAmmo = undefined;
  assert.equal(equipmentAdvice(input, 1001).readiness, "unknown");
});
