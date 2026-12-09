import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLevels, stepReturn, isStale } from "../src/index-math.mjs";

test("level starts at 100 and moves by the mean return", () => {
  const series = [
    { at: "t0", prices: [{ symbol: "A", price: 10, ageMinutes: 1 }, { symbol: "B", price: 20, ageMinutes: 1 }] },
    { at: "t1", prices: [{ symbol: "A", price: 11, ageMinutes: 1 }, { symbol: "B", price: 20, ageMinutes: 1 }] },
  ];
  const levels = buildLevels(series);
  assert.equal(levels[0].level, 100);
  // A +10%, B 0%, mean +5%
  assert.ok(Math.abs(levels[1].level - 105) < 1e-9);
});

test("a stale feed is excluded from returns, not used as a new price", () => {
  const prev = [{ symbol: "A", price: 10, ageMinutes: 1 }, { symbol: "B", price: 20, ageMinutes: 1 }];
  const curr = [{ symbol: "A", price: 11, ageMinutes: 1 }, { symbol: "B", price: 50, ageMinutes: 2000 }];
  const step = stepReturn(prev, curr);
  assert.deepEqual(step.excluded, ["B"]);
  assert.equal(step.used, 1);
  assert.ok(Math.abs(step.factor - 1.1) < 1e-9);
});

test("staleness threshold", () => {
  assert.equal(isStale(60), false);
  assert.equal(isStale(24 * 60 + 1), true);
});
