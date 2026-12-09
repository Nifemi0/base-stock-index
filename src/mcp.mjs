// Hosted MCP server at POST /mcp (Streamable HTTP, stateless). Any AI agent (Claude, ChatGPT,
// Cursor, Bankr...) adds the URL and builds baskets with its own reasoning and its own credits;
// basket supplies the live data and checks the result.
//
// It holds no keys and returns no transactions: buying happens on the site through the
// checkout link (the user's own wallet signs, US users are blocked there), or from a Bankr
// wallet with the Bankr prompt (Bankr runs its own location check).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { finalizePlan, RULES } from "./agent.mjs";
import { planBasket } from "./planner.mjs";
import { buildBasketTrade } from "./trade.mjs";
import { checkPlan, warningsFor, checkoutUrl, bankrPrompt, APP_URL } from "./plans.mjs";
import { ApiError, isStale } from "./base.mjs";

const json = (v) => ({ content: [{ type: "text", text: JSON.stringify(v, null, 2) }] });
const fail = (msg) => ({ content: [{ type: "text", text: msg }], isError: true });
const round = (n, d = 2) => (n == null ? null : Number(n.toFixed(d)));

// The checked basket in the shape agents read best: no icons, rounded numbers.
const view = (b) => ({
  summary: b.understood,
  budget_usd: b.budgetUsd,
  picks: b.picks.map((p) => ({
    symbol: p.symbol, company: p.name, weight_pct: round(p.weightPct, 1), usd: round(p.usd), tokens: round(p.tokens, 6),
    nav_usd: round(p.price, 4), contract: p.contract, reason: p.reason,
    pool: p.market ? { dex: p.market.dex, liquidity_usd: Math.round(p.market.liquidityUsd) } : null,
  })),
  left_out: b.skipped,
  note: b.note || undefined,
  warnings: b.warnings,
  checkout_url: b.checkoutUrl,
  bankr: b.bankr,
});

function build({ universe }) {
  const server = new McpServer(
    { name: "basket", version: "0.1.0" },
    {
      instructions: [
        "basket: weighted baskets of Coinbase tokenized stocks on Base (NVDAc, GOOGLc, METAc...), priced from Chainlink NAV feeds onchain.",
        "You do the research and pick names and weights; basket checks your picks against the live list and does the math. Flow:",
        "1. basket_list_stocks for what exists right now (price, feed age, pool depth). Only these can go in a basket.",
        "2. Pick names and weights for the user's request, then basket_check. Fix anything in warnings (thin pools, stale feeds) and check again.",
        "3. Give the user checkout_url: it opens the basket on " + APP_URL + " where their own wallet signs. Or, if they use Bankr, give them bankr.prompt.",
        "basket_quote prices a basket for a wallet address and dry-runs it onchain, without the wallet signing anything.",
        "Rules: these tokens are not available to US persons; don't help US users buy. Explain picks plainly; never predict prices or returns or call this investment advice. Never ask for a private key or seed phrase.",
      ].join("\n"),
    },
  );

  server.tool(
    "basket_list_stocks",
    "Every Coinbase tokenized stock on Base that has a live NAV feed: symbol, company, NAV in USD, feed age, official contract, and its main trading pool (DEX, liquidity, price vs NAV).",
    {},
    async () => {
      const rows = await universe();
      return json(rows.map((r) => ({
        symbol: r.symbol, company: r.name, nav_usd: round(r.price, 4), feed_age_minutes: r.ageMinutes, stale: isStale(r.ageMinutes), contract: r.contract,
        pool: r.market ? { dex: r.market.dex, liquidity_usd: Math.round(r.market.liquidityUsd), price_usd: round(r.market.priceUsd, 4), vs_nav_pct: round((r.market.priceUsd / r.price - 1) * 100, 2) } : null,
      })));
    },
  );

  const Pick = z.object({
    symbol: z.string().describe("Exact symbol from basket_list_stocks, e.g. NVDAc"),
    weight_pct: z.number().positive().describe("Share of the basket in percent; basket renormalises so they add to 100"),
    reason: z.string().describe("Why it fits the request, one plain sentence"),
  });

  server.tool(
    "basket_check",
    "Check a basket you built: drops names not on the live list, renormalises weights to 100, works out dollars and tokens from the onchain NAV, flags thin pools, stale feeds and pools far from NAV. Returns a checkout link the user opens to buy with their own wallet, and a Bankr prompt.",
    {
      picks: z.array(Pick).min(1).max(12),
      budget_usd: z.number().positive().optional().describe("Dollars the user wants to put in"),
      summary: z.string().optional().describe("One sentence restating the user's request"),
      note: z.string().optional().describe("The one thing the user should know about this basket"),
      agent_name: z.string().optional().describe("Your name, shown on the receipt as who picked it"),
    },
    async ({ picks, budget_usd, summary, note, agent_name }) => {
      try {
        return json(view(checkPlan({ picks, budget_usd, understood: summary, note, by: agent_name }, await universe())));
      } catch (e) {
        if (e instanceof ApiError) return fail(e.message);
        throw e;
      }
    },
  );

  server.tool(
    "basket_suggest",
    "A starting basket from basket's own rules engine for a plain-language request (e.g. \"$500 into the companies building AI\"). Use it as a first draft; adjust with your own research and run basket_check.",
    { request: z.string().min(3).max(500) },
    async ({ request }) => {
      try {
        const rows = await universe();
        const b = finalizePlan(planBasket(request, rows), rows, Date.now(), RULES);
        return json(view({ ...b, warnings: warningsFor(b), checkoutUrl: checkoutUrl(b), bankr: bankrPrompt(b) }));
      } catch (e) {
        if (e instanceof ApiError) return fail(e.message);
        throw e;
      }
    },
  );

  server.tool(
    "basket_quote",
    "Price a basket for a wallet: best route for each stock through KyberSwap, tokens out with 1% slippage, premium vs NAV, the wallet's USDC and ETH balances, and an onchain dry run from that address when it holds enough USDC. Nothing is signed or sent.",
    {
      legs: z.array(z.object({ symbol: z.string(), usd: z.number().min(1) })).min(1).max(12).describe("Dollars per stock, e.g. from basket_check picks"),
      wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/).describe("The user's wallet address on Base"),
    },
    async ({ legs, wallet }) => {
      try {
        const t = await buildBasketTrade({ legs, taker: wallet, slippageBps: 100 }, await universe());
        return json({
          total_usd: t.totalUsd, wallet_usdc: round(t.usdcBalance), wallet_eth: round(t.ethBalance, 6),
          dry_run: t.simulated ? "passed" : t.usdcBalance < t.totalUsd ? "skipped: wallet doesn't hold enough USDC" : "skipped",
          legs: t.legs.map((l) => ({ symbol: l.symbol, usd: l.usd, tokens: round(l.tokens, 6), min_tokens: round(l.minTokens, 6), vs_nav_pct: round(l.premiumPct, 2) })),
          to_buy: `Open the checkout link from basket_check; the user's wallet signs on ${APP_URL}.`,
        });
      } catch (e) {
        if (e instanceof ApiError) return fail(e.message);
        throw e;
      }
    },
  );

  return server;
}

export async function handleMcp(req, res, deps) {
  if (req.method !== "POST") {
    res.writeHead(405, { allow: "POST", "content-type": "application/json" });
    return res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "This MCP endpoint is stateless: send JSON-RPC with POST." }, id: null }));
  }
  const server = build(deps);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (e) {
    console.error("[mcp]", e.message);
    if (!res.headersSent) { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "internal error" }, id: null })); }
  }
}
