import { test } from "node:test";
import assert from "node:assert/strict";
import { tierProgress, proportion, formatProportion } from "./statistics";

test("XP percentage uses the current tier interval and clamps invalid XP", () => {
  assert.equal(tierProgress(50, 25, 75).percentage, 50);
  assert.equal(tierProgress(75, 75, 200).percentage, 0);
  assert.equal(tierProgress(1000, 1000).percentage, 100);
  assert.equal(tierProgress(-10, 0, 25).percentage, 0);
  assert.equal(tierProgress(NaN, 0, 25).percentage, 0);
  assert.equal(tierProgress(999, 25, 75).percentage, 100);
  assert.throws(() => tierProgress(25, 25, 25));
});

test("feedback percentages expose sample counts and Wilson uncertainty instead of invented skill", () => {
  assert.equal(proportion(9, 10)?.percentage, 90);
  const one = proportion(1, 1)!;
  assert.equal(one.percentage, 100);
  assert.ok(one.low < 25);
  assert.ok(one.high <= 100);
  assert.equal(proportion(0, 0), undefined);
  assert.equal(proportion(2, 1), undefined);
  assert.match(formatProportion("Feedback agreement", 9, 10, true), /9\/10.*95% Wilson/);
  assert.match(formatProportion("Feedback agreement", 0, 0), /unknown/);
});
