// Index math. Pure functions so they can be tested without the network.
//
// Method: equal-weighted, chain-linked daily returns.
//   level_0 = 100
//   level_t = level_(t-1) * (1 + mean over names of r_i,t)
// where r_i,t = price_i,t / price_i,(t-1) - 1, using only names whose price
// is fresh at both points. A stale price is never used as a new price.

export const STALE_AFTER_MINUTES = 24 * 60; // feeds older than this are flagged stale

export function isStale(ageMinutes, threshold = STALE_AFTER_MINUTES) {
  return ageMinutes > threshold;
}

// prev, curr: arrays of { symbol, price, ageMinutes } for the same basket.
// Returns { level factor, names used, names excluded }.
export function stepReturn(prev, curr) {
  const prevBy = new Map(prev.map((p) => [p.symbol, p]));
  const returns = [];
  const excluded = [];
  for (const c of curr) {
    const p = prevBy.get(c.symbol);
    if (!p || isStale(c.ageMinutes) || isStale(p.ageMinutes)) {
      excluded.push(c.symbol);
      continue;
    }
    returns.push(c.price / p.price - 1);
  }
  const meanReturn = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  return { factor: 1 + meanReturn, used: returns.length, excluded };
}

// series: array of { at, prices: [{symbol, price, ageMinutes}] }, oldest first.
export function buildLevels(series) {
  let level = 100;
  const out = [];
  for (let i = 0; i < series.length; i++) {
    if (i === 0) {
      out.push({ at: series[i].at, level, used: series[i].prices.length, excluded: [] });
      continue;
    }
    const step = stepReturn(series[i - 1].prices, series[i].prices);
    level *= step.factor;
    out.push({ at: series[i].at, level, used: step.used, excluded: step.excluded });
  }
  return out;
}
