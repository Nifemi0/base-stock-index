import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPlan, readCheckout } from "../src/plans.mjs";
import { ApiError } from "../src/base.mjs";

const row = (symbol, price, liquidityUsd, priceUsd = price) => ({
  symbol, name: symbol, icon: "", contract: "0x" + symbol.padEnd(40, "0").slice(0, 40).replace(/[^0-9a-f]/gi, "0"),
  price, ageMinutes: 5, market: { dex: "aerodrome", quote: "USDC", priceUsd, liquidityUsd, volume24hUsd: 0, pairUrl: "" },
});
const universe = [row("NVDAc", 200, 4_000_000), row("ANTc", 100, 50_000), row("FLATc", 10, 1_000_000, 10.5)];

test("an agent's basket is checked: unknown names dropped, weights renormalised, dollars from NAV", () => {
  const b = checkPlan({ budget_usd: 1000, by: "Claude", picks: [
    { symbol: "nvdac", weight_pct: 60, reason: "chips" },
    { symbol: "ANTc", weight_pct: 20, reason: "models" },
    { symbol: "FAKEc", weight_pct: 20, reason: "nope" },
  ] }, universe);
  assert.deepEqual(b.picks.map((p) => [p.symbol, p.weightPct]), [["NVDAc", 75], ["ANTc", 25]]);
  assert.equal(b.picks[0].usd, 750);
  assert.equal(b.picks[0].tokens, 3.75);
  assert.equal(b.model, "Claude");
  assert.equal(b.skipped[0].symbol, "FAKEc");
  // $250 is 0.5% of ANTc's $50k pool, under the 2% line, so no warning.
  assert.ok(!b.warnings.some((w) => w.startsWith("ANTc")));
  assert.match(b.bankr.prompt, /^buy \$750\.00 of 0x\S+ on base\nbuy \$250\.00 of 0x\S+ on base$/);
  assert.match(b.bankr.note, /ANTc/);
});

test("thin pools and pools far from NAV are flagged", () => {
  const b = checkPlan({ budget_usd: 10_000, picks: [{ symbol: "ANTc", weight_pct: 50 }, { symbol: "FLATc", weight_pct: 50 }] }, universe);
  assert.ok(b.warnings.some((w) => w.startsWith("ANTc") && /2% of its pool/.test(w)));
  assert.ok(b.warnings.some((w) => w.startsWith("FLATc") && /5\.0% above NAV/.test(w)));
});

test("checkout links round-trip", () => {
  const b = checkPlan({ budget_usd: 300, understood: "AI", by: "Bankr", picks: [{ symbol: "NVDAc", weight_pct: 2, reason: "a" }, { symbol: "ANTc", weight_pct: 1, reason: "b" }] }, universe);
  const back = checkPlan(readCheckout(new URL(b.checkoutUrl).searchParams.get("b")), universe);
  assert.deepEqual(back.picks.map((p) => [p.symbol, Math.round(p.weightPct)]), [["NVDAc", 67], ["ANTc", 33]]);
  assert.equal(back.budgetUsd, 300);
  assert.equal(back.model, "Bankr");
});

test("bad input is refused with a clear message", () => {
  assert.throws(() => checkPlan({}, universe), ApiError);
  assert.throws(() => checkPlan({ picks: [{ symbol: "NVDAc", weight_pct: 1 }], budget_usd: -5 }, universe), /budget_usd/);
  assert.throws(() => readCheckout("not-a-link"), /broken/);
});
