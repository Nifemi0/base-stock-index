// Serves the page and two endpoints:
//   GET  /api/universe  live NAV for every Coinbase stock on Base with a feed
//   POST /api/basket    { request } -> a basket built by the agent
//   POST /api/trade     { legs: [{symbol, usd}], taker, slippageBps } -> unsigned calls for the user's wallet
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
// Load ANTHROPIC_API_KEY (and anything else) from .env if it exists. .env is gitignored.
try { process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url))); } catch {}

import { readUniverse } from "./feeds.mjs";
import { readMarkets } from "./market.mjs";
import { askAgent, AgentError } from "./agent.mjs";
import { buildBasketTrade, TradeError } from "./trade.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT || 8765);
const UNIVERSE_TTL_MS = 5 * 60 * 1000;
const MAX_REQUEST_CHARS = 500;

const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const PUBLIC = new Set(["/index.html", "/data/index.json"]);

let cache = null;
async function universe() {
  if (cache && Date.now() - cache.at < UNIVERSE_TTL_MS) return cache;
  const rows = await readUniverse();
  // Market data is a bonus: if DexScreener is down, baskets still work without buy links.
  const markets = await readMarkets(rows.map((r) => r.contract)).catch((e) => { console.error("markets:", e.message); return new Map(); });
  for (const r of rows) r.market = markets.get(r.contract.toLowerCase()) ?? null;
  cache = { at: Date.now(), rows };
  return cache;
}

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000) throw new AgentError("Request too large.", 413);
  }
  return raw ? JSON.parse(raw) : {};
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === "/api/universe" && req.method === "GET") {
      const u = await universe();
      return send(res, 200, { readAt: new Date(u.at).toISOString(), names: u.rows });
    }

    if (url.pathname === "/api/basket" && req.method === "POST") {
      const body = await readBody(req).catch((e) => { throw e instanceof AgentError ? e : new AgentError("Body must be JSON.", 400); });
      const request = String(body.request ?? "").trim();
      if (!request) throw new AgentError("Say what you want in the basket.", 400);
      if (request.length > MAX_REQUEST_CHARS) throw new AgentError(`Keep it under ${MAX_REQUEST_CHARS} characters.`, 400);
      const u = await universe();
      const basket = await askAgent(request, u.rows);
      return send(res, 200, { ...basket, pricesReadAt: new Date(u.at).toISOString() });
    }

    if (url.pathname === "/api/trade" && req.method === "POST") {
      const body = await readBody(req).catch((e) => { throw e instanceof AgentError ? e : new TradeError("Body must be JSON."); });
      const u = await universe();
      return send(res, 200, await buildBasketTrade(body, u.rows));
    }

    if (req.method !== "GET") return send(res, 405, { error: "Method not allowed" });
    const path = url.pathname === "/" ? "/index.html" : normalize(url.pathname).replace(/\\/g, "/");
    if (!PUBLIC.has(path)) return send(res, 404, { error: "Not found" });
    const file = await readFile(join(ROOT, path));
    return send(res, 200, file, TYPES[extname(path)] ?? "application/octet-stream");
  } catch (err) {
    if (err instanceof AgentError || err instanceof TradeError) return send(res, err.status, { error: err.message });
    console.error(err);
    return send(res, 500, { error: "Something went wrong reading prices or running the agent." });
  }
});

server.listen(PORT, () => console.log(`basket agent on http://localhost:${PORT}`));
