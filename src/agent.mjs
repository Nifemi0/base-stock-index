// The basket agent: turns a plain-language request into a weighted basket of
// Coinbase tokenized stocks on Base, using only names that have a live NAV feed.
//
// The Claude SDK is loaded only when the server has Claude credentials, so the
// rules-engine path (and every cold start) skips it.
import { ApiError, STALE_AFTER_MINUTES, isStale } from "./base.mjs";
import { planBasket } from "./planner.mjs";
import { buyUrl } from "./market.mjs";

export const MODEL = "claude-opus-5-5";
export const RULES = "rules engine";

const planSchema = (z) => z.object({
  understood: z.string().describe("One sentence restating what the user asked for, in plain words."),
  budget_usd: z.number().nullable().describe("Dollar amount the user wants to put in, or null if they gave none."),
  picks: z.array(
    z.object({
      symbol: z.string().describe("Exact symbol from the list, e.g. NVDAc."),
      weight_pct: z.number().describe("Share of the basket, in percent. All picks sum to 100."),
      reason: z.string().describe("Why this name fits the request, one short sentence."),
    }),
  ),
  skipped: z.array(
    z.object({
      symbol: z.string(),
      reason: z.string().describe("Why it was left out, one short sentence."),
    }),
  ).describe("Names a reader might expect in this basket but that you left out. Empty if none."),
  note: z.string().describe("The one thing the user should know about this basket: a concentration, a gap in the list, or a stale price."),
});

const SYSTEM = `You build baskets of Coinbase tokenized stocks on Base for the person asking.

You get the full list of names that have a live NAV price feed on Base: symbol, company, NAV in USD, and how many minutes ago the feed last updated. That list is everything that can go in a basket.

Rules:
- Use only symbols from the list, spelled exactly as given. Never invent a name, even if the user asks for a company that is not there; say it is missing in "note" instead.
- Weights are percentages that add up to 100. Prefer round numbers. Use between 2 and 8 names unless the user asks for something else.
- A feed older than ${STALE_AFTER_MINUTES / 60} hours is stale. Leave stale names out unless the user asks for them by name, and say so in "skipped".
- If the request cannot be met from the list, build the closest basket you can and say plainly in "note" what is missing.
- Reasons are about the company and how it fits the request. Do not predict prices or returns.
- pool_liquidity_usd is how much money sits in the stock's main trading pool on Base. Keep each pick's dollar amount under about 2% of it, or leave the name out and say why in "skipped".
- Write for someone who is not a finance person: short sentences, no jargon.`;

let sdk;
async function claude() {
  if (!sdk) {
    const [{ default: Anthropic }, { z }, { betaZodOutputFormat }] = await Promise.all([
      import("@anthropic-ai/sdk"), import("zod"), import("@anthropic-ai/sdk/helpers/beta/zod"),
    ]);
    sdk = { Anthropic, client: new Anthropic(), format: betaZodOutputFormat(planSchema(z)) };
  }
  return sdk;
}

export const hasClaude = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

// Claude when the server has credentials, the rules-based picker otherwise.
export async function askAgent(request, universe) {
  if (!hasClaude()) return finalizePlan(planBasket(request, universe), universe, Date.now(), RULES);
  return askClaude(request, universe);
}

async function askClaude(request, universe) {
  const list = universe.map((u) => ({
    symbol: u.symbol,
    company: u.name,
    nav_usd: Number(u.price.toFixed(4)),
    feed_age_minutes: u.ageMinutes,
    pool_liquidity_usd: u.market ? Math.round(u.market.liquidityUsd) : null,
  }));

  let response;
  const { Anthropic, client, format } = await claude();
  try {
    response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `Names available right now:\n${JSON.stringify(list)}\n\nRequest: ${request}`,
        },
      ],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new ApiError("The server's Claude credentials were rejected.", 503);
    if (err instanceof Anthropic.RateLimitError) throw new ApiError("Too many requests to Claude right now. Try again in a minute.", 429);
    if (err instanceof Anthropic.APIError) throw new ApiError(`Claude API error ${err.status}: ${err.message}`, 502);
    if (/credentials|api key|apiKey|authToken/i.test(String(err?.message))) {
      throw new ApiError("No Claude credentials on the server. Set ANTHROPIC_API_KEY and restart.", 503);
    }
    throw err;
  }

  if (response.stop_reason === "refusal") throw new ApiError("The agent declined this request. Try asking for a basket in different words.", 422);
  if (response.stop_reason === "max_tokens" || !response.parsed_output) throw new ApiError("The agent's answer was cut off. Try a shorter request.", 502);
  return finalizePlan(response.parsed_output, universe);
}

// Checks the model's plan against the live list and does the arithmetic ourselves:
// unknown symbols are dropped, weights are renormalised to 100, and dollar amounts
// and token counts come from the NAV we read, never from the model.
export function finalizePlan(plan, universe, now = Date.now(), pickedBy = MODEL) {
  const bySymbol = new Map(universe.map((u) => [u.symbol.toLowerCase(), u]));
  const seen = new Set();
  const dropped = [];
  const kept = [];

  for (const pick of plan.picks) {
    const row = bySymbol.get(String(pick.symbol).toLowerCase());
    if (!row) {
      dropped.push({ symbol: pick.symbol, reason: "Not in the list of names with a live price feed." });
      continue;
    }
    if (seen.has(row.symbol) || !(pick.weight_pct > 0)) continue;
    seen.add(row.symbol);
    kept.push({ row, weight: pick.weight_pct, reason: pick.reason });
  }
  if (kept.length === 0) throw new ApiError("The agent could not build a basket from the names available. Try a broader request.", 422);

  const total = kept.reduce((s, k) => s + k.weight, 0);
  const budget = plan.budget_usd && plan.budget_usd > 0 ? plan.budget_usd : null;

  const picks = kept.map(({ row, weight, reason }) => {
    const weightPct = (weight / total) * 100;
    const usd = budget ? (budget * weightPct) / 100 : null;
    return {
      symbol: row.symbol,
      name: row.name,
      icon: row.icon,
      contract: row.contract,
      price: row.price,
      ageMinutes: row.ageMinutes,
      stale: isStale(row.ageMinutes),
      weightPct,
      reason,
      usd,
      tokens: usd != null ? usd / row.price : null,
      market: row.market ?? null,
      buyUrl: buyUrl(row.market, row.contract),
    };
  });
  picks.sort((a, b) => b.weightPct - a.weightPct);

  return {
    understood: plan.understood,
    budgetUsd: budget,
    picks,
    skipped: [...plan.skipped.filter((s) => !seen.has(s.symbol)), ...dropped],
    note: plan.note,
    builtAt: new Date(now).toISOString(),
    model: pickedBy,
  };
}
