import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRequest, planBasket, roundWeights } from "../src/planner.mjs";

const row = (symbol, liquidityUsd, ageMinutes = 10) => ({ symbol, name: symbol, price: 100, ageMinutes, contract: "0x" + symbol, market: { liquidityUsd } });
const universe = [
  row("NVDAc", 4_000_000), row("GOOGLc", 1_800_000), row("METAc", 1_100_000), row("MSFTc", 370_000),
  row("AAPLc", 330_000), row("AMZNc", 29_000), row("ANTc", 111_000), row("TSLAc", 41_000),
  row("INTCc", 10_000), row("SNDKc", 1_000_000), row("MSTRc", 84_000), row("CRCLc", 10_000), row("SPCXc", 970_000, 3000),
];
const syms = (plan) => plan.picks.map((p) => p.symbol);

test("reads budget, count, equal weight and exclusions", () => {
  const q = parseRequest("Top 3 stocks, $1.5k, equal weight, big tech but no Tesla");
  assert.equal(q.budget, 1500);
  assert.equal(q.count, 3);
  assert.equal(q.equal, true);
  assert.ok(q.excluded.symbols.has("TSLAc"));
  assert.ok(q.themes.includes("bigtech"));
});

test("'without holding bitcoin' asks for bitcoin exposure, not an exclusion", () => {
  const q = parseRequest("Bitcoin exposure without holding bitcoin");
  assert.equal(q.excluded.tags.size, 0);
  assert.deepEqual(syms(planBasket("Bitcoin exposure without holding bitcoin", universe)), ["MSTRc"]);
});

test("excluded themes are honoured", () => {
  const plan = planBasket("$250, nothing that's mostly a chip company", universe);
  for (const s of ["NVDAc", "INTCc", "SNDKc"]) assert.ok(!syms(plan).includes(s));
});

test("stale feeds and thin pools are skipped with a reason", () => {
  const plan = planBasket("$5,000 in pre-IPO companies", universe);
  assert.ok(!syms(plan).includes("SPCXc"), "stale feed left out");
  assert.ok(plan.skipped.some((s) => s.symbol === "SPCXc" && /day old/.test(s.reason)));
  assert.ok(plan.skipped.some((s) => s.symbol === "ANTc" && /thin/.test(s.reason)));
});

test("weights are whole numbers that add to 100", () => {
  for (const w of [roundWeights([1, 1, 1]), roundWeights([4, 3, 3, 3, 2]), roundWeights([1, 1, 1, 1, 1, 1, 1])]) {
    assert.equal(w.reduce((s, x) => s + x, 0), 100);
    assert.ok(w.every(Number.isInteger));
  }
  const plan = planBasket("$500 into the companies building AI", universe);
  assert.equal(plan.picks.reduce((s, p) => s + p.weight_pct, 0), 100);
  assert.ok(syms(plan).includes("NVDAc") && syms(plan).includes("ANTc"));
});
