// Baskets built by someone else's agent (over MCP, the API or a checkout link). basket does
// the checking: symbols must be on the live list, weights are renormalised, dollars and
// tokens come from the onchain NAV, and thin pools, stale feeds and pricey pools are flagged.
import { finalizePlan } from "./agent.mjs";
import { ApiError } from "./base.mjs";

export const APP_URL = process.env.APP_URL || "https://basket-on-base.vercel.app";
const MAX_PICKS = 12;
const MAX_REASON = 160;
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Names Bankr's tokenized-stocks page (docs.bankr.bot, Dec 2026) confirms by name; its list goes on,
// so anything else is "may not be supported", not "unsupported".
const BANKR_LISTED = new Set(["AAPLc", "AMDc", "AMZNc", "GOOGLc", "METAc", "MSFTc", "MSTRc", "NVDAc", "TSLAc"]);

// Accepts { picks: [{ symbol, weight_pct, reason }], budget_usd?, understood?, note?, by? }.
export function checkPlan(input, universe) {
  const picks = Array.isArray(input?.picks) ? input.picks : null;
  if (!picks?.length) throw new ApiError("Send picks: [{ symbol, weight_pct, reason }].", 400);
  if (picks.length > MAX_PICKS) throw new ApiError(`At most ${MAX_PICKS} names in a basket.`, 400);
  const budget = input.budget_usd == null ? null : Number(input.budget_usd);
  if (budget != null && !(budget > 0 && budget <= 1_000_000)) throw new ApiError("budget_usd must be a positive number of dollars.", 400);
  const plan = {
    understood: clip(input.understood, 200) || "A basket your agent built.",
    budget_usd: budget,
    picks: picks.map((p) => ({ symbol: clip(p?.symbol, 16), weight_pct: Number(p?.weight_pct ?? p?.weight ?? 0), reason: clip(p?.reason, MAX_REASON) || "Picked by your agent." })),
    skipped: [],
    note: clip(input.note, 240),
  };
  const by = clip(input.by, 40) || "your agent";
  return forAgents(finalizePlan(plan, universe, Date.now(), by));
}

// A checked basket plus what an agent needs next: what to fix, where to buy it, and the Bankr prompt.
export const forAgents = (b) => ({ ...b, warnings: warningsFor(b), checkoutUrl: checkoutUrl(b), bankr: bankrPrompt(b) });

export function warningsFor(b) {
  const out = [];
  for (const p of b.picks) {
    if (p.stale) out.push(`${p.symbol}: its NAV feed is ${Math.round(p.ageMinutes / 60)}h old.`);
    if (!p.market) { out.push(`${p.symbol}: no trading pool on Base, so it can't be bought here.`); continue; }
    if (p.usd != null && p.usd > p.market.liquidityUsd * 0.02) out.push(`${p.symbol}: $${Math.round(p.usd)} is more than 2% of its pool ($${Math.round(p.market.liquidityUsd / 1000)}k); expect price impact. Lower its weight or the budget.`);
    const gap = p.market.priceUsd / p.price - 1;
    if (Math.abs(gap) > 0.01) out.push(`${p.symbol}: its pool trades ${(gap * 100).toFixed(1)}% ${gap > 0 ? "above" : "below"} NAV.`);
  }
  return out;
}

// A link that opens this basket on the site, ready for the user's own wallet to sign.
export function checkoutUrl(b) {
  const payload = { u: b.understood, $: b.budgetUsd, n: b.note || undefined, by: b.model, p: b.picks.map((p) => [p.symbol, Number(p.weightPct.toFixed(2)), p.reason]) };
  return `${APP_URL}/?b=${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
}

export function readCheckout(b64) {
  try {
    const x = JSON.parse(Buffer.from(String(b64), "base64url").toString("utf8"));
    return { understood: x.u, budget_usd: x.$ ?? null, note: x.n, by: x.by, picks: (x.p ?? []).map(([symbol, weight_pct, reason]) => ({ symbol, weight_pct, reason })) };
  } catch {
    throw new ApiError("That checkout link is broken.", 400);
  }
}

// What to tell Bankr's agent to buy each leg from a Bankr wallet, by official contract address.
export function bankrPrompt(b) {
  if (!b.budgetUsd) return { note: "Set budget_usd to get a Bankr buy prompt." };
  const legs = b.picks.filter((p) => p.market && p.usd >= 1);
  const missing = legs.filter((p) => !BANKR_LISTED.has(p.symbol)).map((p) => p.symbol);
  return {
    prompt: legs.map((p) => `buy $${p.usd.toFixed(2)} of ${p.contract} on base`).join("\n"),
    note: [
      "Paste into Bankr (bankr.bot) to buy from a Bankr wallet. Bankr asks for location verification before stock buys and is not available in the US or UK.",
      missing.length ? `Bankr's docs don't list ${missing.join(", ")} by name; it may refuse those legs.` : "",
    ].filter(Boolean).join(" "),
  };
}
