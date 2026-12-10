// The request handler, shared by the local server (src/server.mjs) and Vercel (api/index.mjs).
//   GET  /api/universe  live NAV for every Coinbase stock on Base with a feed
//   GET  /api/region    whether buying is open from the caller's country
//   POST /api/basket    { request } -> a basket built by the agent
//                       { plan } or { checkout } -> a basket another agent built, checked
//   POST /mcp           MCP (Streamable HTTP, stateless) for AI agents; see src/mcp.mjs
//   POST /api/trade     { legs: [{symbol, usd}], taker, slippageBps } -> unsigned calls for the user's wallet
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { listTokens, readPrices } from "./feeds.mjs";
import { readMarkets } from "./market.mjs";
import { askAgent } from "./agent.mjs";
import { buildBasketTrade } from "./trade.mjs";
import { ApiError } from "./base.mjs";
import { checkPlan, readCheckout } from "./plans.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TOKENS_TTL_MS = 6 * 60 * 60 * 1000; // which stocks exist changes rarely
const PRICES_TTL_MS = 60 * 1000;          // prices and pools, once a minute
const MAX_REQUEST_CHARS = 500;

// Buying is closed to US persons. The US and its territories are blocked by country; the page also
// asks every buyer to confirm they are not a US person. Override with BLOCKED_COUNTRIES=US,PR,...
const BLOCKED = new Set((process.env.BLOCKED_COUNTRIES ?? "US,PR,GU,VI,AS,MP,UM").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));

// Vercel sets x-vercel-ip-country from the caller's IP at its edge. Locally there is no header, so nothing is blocked.
export function region(req) {
  const country = String(req.headers["x-vercel-ip-country"] ?? "").toUpperCase() || null;
  return { country, buyingOpen: !(country && BLOCKED.has(country)) };
}

const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const PUBLIC = new Set(["/index.html"]);

let tokens = null;
async function tokenList() {
  if (!tokens || Date.now() - tokens.at > TOKENS_TTL_MS) tokens = { at: Date.now(), list: await listTokens() };
  return tokens.list;
}

// Pools are a bonus: if DexScreener fails, keep the last pools we read rather than telling
// everyone nothing can be bought, and with none to fall back on, try again in 10 seconds.
let lastMarkets = null;
async function readAll() {
  const list = await tokenList();
  let retrySoon = false;
  // Prices (one Multicall on Base) and pools (DexScreener) at the same time.
  const [rows, markets] = await Promise.all([
    readPrices(list),
    readMarkets(list.map((t) => t.contract_address)).then((m) => (lastMarkets = m)).catch((e) => {
      console.error("markets:", e.message);
      retrySoon = !lastMarkets;
      return lastMarkets ?? new Map();
    }),
  ]);
  for (const r of rows) r.market = markets.get(r.contract.toLowerCase()) ?? null;
  return { at: retrySoon ? Date.now() - PRICES_TTL_MS + 10_000 : Date.now(), rows };
}

// Served from memory; once it's a minute old the next caller still gets it at once while it refreshes.
let cache = null, refreshing = null;
async function universe() {
  const fresh = cache && Date.now() - cache.at < PRICES_TTL_MS;
  if (!fresh && !refreshing) {
    refreshing = readAll().then((u) => (cache = u)).finally(() => { refreshing = null; });
    refreshing.catch((e) => console.error("refresh:", e.message)); // a caller served the old copy won't see this
  }
  if (cache && Date.now() - cache.at < 10 * PRICES_TTL_MS) return cache;
  return refreshing;
}

function send(res, status, body, type = "application/json", cacheControl = "no-store") {
  res.writeHead(status, { "content-type": type, "cache-control": cacheControl });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000) throw new ApiError("Request too large.", 413);
  }
  return raw ? JSON.parse(raw) : {};
}

const readJson = (req) => readBody(req).catch((e) => { throw e instanceof ApiError ? e : new ApiError("Body must be JSON."); });

export async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === "/api/universe" && req.method === "GET") {
      const u = await universe();
      // Vercel's edge keeps it for a minute, so most visitors never wait on Base at all.
      return send(res, 200, { readAt: new Date(u.at).toISOString(), names: u.rows }, "application/json", "public, s-maxage=60, stale-while-revalidate=300");
    }

    if (url.pathname === "/api/region" && req.method === "GET") return send(res, 200, region(req));

    if (url.pathname === "/mcp") {
      const { handleMcp } = await import("./mcp.mjs"); // loaded only when an agent calls
      return handleMcp(req, res, { universe: async () => (await universe()).rows });
    }

    if (url.pathname === "/api/basket" && req.method === "POST") {
      const body = await readJson(req);
      // A basket another agent built (API or checkout link): check it rather than build one.
      if (body.plan || body.checkout) {
        const u = await universe();
        const plan = body.plan ?? readCheckout(body.checkout);
        return send(res, 200, { ...checkPlan(plan, u.rows), pricesReadAt: new Date(u.at).toISOString() });
      }
      const request = String(body.request ?? "").trim();
      if (!request) throw new ApiError("Say what you want in the basket.", 400);
      if (request.length > MAX_REQUEST_CHARS) throw new ApiError(`Keep it under ${MAX_REQUEST_CHARS} characters.`, 400);
      const u = await universe();
      const basket = await askAgent(request, u.rows);
      return send(res, 200, { ...basket, pricesReadAt: new Date(u.at).toISOString() });
    }

    if (url.pathname === "/api/trade" && req.method === "POST") {
      if (!region(req).buyingOpen) throw new ApiError("basket isn't available to US persons, so buying is closed from your location.", 451);
      const body = await readJson(req);
      const u = await universe();
      return send(res, 200, await buildBasketTrade(body, u.rows));
    }

    if (req.method !== "GET") return send(res, 405, { error: "Method not allowed" });
    const path = url.pathname === "/" ? "/index.html" : normalize(url.pathname).replace(/\\/g, "/");
    if (!PUBLIC.has(path)) return send(res, 404, { error: "Not found" });
    const file = await readFile(join(ROOT, path));
    return send(res, 200, file, TYPES[extname(path)] ?? "application/octet-stream");
  } catch (err) {
    if (err instanceof ApiError) return send(res, err.status, { error: err.message });
    console.error(err);
    return send(res, 500, { error: "Something went wrong reading prices or running the agent." });
  }
}
