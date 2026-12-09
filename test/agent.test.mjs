import { test } from "node:test";
import assert from "node:assert/strict";
import { finalizePlan } from "../src/agent.mjs";

const universe = [
  { symbol: "NVDAc", name: "NVIDIA", price: 200, ageMinutes: 30, contract: "0x1" },
  { symbol: "AAPLc", name: "Apple", price: 100, ageMinutes: 60, contract: "0x2" },
  { symbol: "INTCc", name: "Intel", price: 25, ageMinutes: 2000, contract: "0x3" },
];

const plan = (picks, budget = null) => ({ understood: "x", budget_usd: budget, picks, skipped: [], note: "n" });

test("drops symbols that are not in the live list", () => {
  const out = finalizePlan(plan([
    { symbol: "NVDAc", weight_pct: 50, reason: "a" },
    { symbol: "FAKEc", weight_pct: 50, reason: "b" },
  ]), universe);
  assert.deepEqual(out.picks.map((p) => p.symbol), ["NVDAc"]);
  assert.equal(out.picks[0].weightPct, 100);
  assert.equal(out.skipped[0].symbol, "FAKEc");
});

test("renormalises weights and does the dollar math from NAV", () => {
  const out = finalizePlan(plan([
    { symbol: "nvdac", weight_pct: 30, reason: "a" },
    { symbol: "AAPLc", weight_pct: 30, reason: "b" },
  ], 1000), universe);
  assert.equal(out.picks[0].weightPct, 50);
  assert.equal(out.picks[0].usd, 500);
  assert.equal(out.picks.find((p) => p.symbol === "NVDAc").tokens, 2.5);
  assert.equal(out.picks.find((p) => p.symbol === "AAPLc").tokens, 5);
});

test("ignores duplicates and zero weights, flags stale feeds", () => {
  const out = finalizePlan(plan([
    { symbol: "INTCc", weight_pct: 40, reason: "a" },
    { symbol: "INTCc", weight_pct: 40, reason: "dup" },
    { symbol: "AAPLc", weight_pct: 0, reason: "zero" },
  ]), universe);
  assert.equal(out.picks.length, 1);
  assert.equal(out.picks[0].stale, true);
  assert.equal(out.picks[0].tokens, null);
});

test("refuses an empty basket", () => {
  assert.throws(() => finalizePlan(plan([{ symbol: "NOPEc", weight_pct: 100, reason: "a" }]), universe), /could not build/);
});
