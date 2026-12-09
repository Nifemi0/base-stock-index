// Takes one snapshot of the basket's NAV feeds, appends it to data/snapshots.json,
// and rewrites data/index.json with the index level series.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { readBasketPrices } from "./feeds.mjs";
import { buildLevels, isStale } from "./index-math.mjs";

const DATA = new URL("../data/", import.meta.url);
const SNAPS = new URL("snapshots.json", DATA);
const OUT = new URL("index.json", DATA);

async function loadSnapshots() {
  if (!existsSync(SNAPS)) return [];
  return JSON.parse(await readFile(SNAPS, "utf8"));
}

const now = Date.now();
const prices = await readBasketPrices(now);
const snapshots = await loadSnapshots();
const at = new Date(now).toISOString();
snapshots.push({
  at,
  prices: prices.map((p) => ({ symbol: p.symbol, price: p.price, ageMinutes: p.ageMinutes, stale: isStale(p.ageMinutes) })),
});

const levels = buildLevels(snapshots);
await mkdir(DATA, { recursive: true });
await writeFile(SNAPS, JSON.stringify(snapshots, null, 2));
await writeFile(
  OUT,
  JSON.stringify(
    {
      method: "equal-weighted chain-linked returns, base 100, stale feeds excluded from returns",
      basket: prices.map((p) => p.symbol),
      latest: levels[levels.length - 1],
      feeds: prices,
      series: levels,
    },
    null,
    2,
  ),
);

console.log(`snapshot at ${at}: ${prices.length} names, index level ${levels[levels.length - 1].level.toFixed(4)}`);
for (const p of prices) {
  console.log(`  ${p.symbol.padEnd(7)} ${String(p.price.toFixed(4)).padStart(12)}  age ${String(p.ageMinutes).padStart(5)} min${isStale(p.ageMinutes) ? "  STALE" : ""}`);
}
