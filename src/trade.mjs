// Builds the transactions to buy a basket with USDC on Base, for the user's own
// wallet to sign. The server never holds keys or funds and never sends anything.
//
// Routes come from the KyberSwap aggregator (no API key). Every answer is checked
// before it reaches the browser: the router must be Kyber's known router, the token
// out must be the official Coinbase contract, the USDC in must match what was asked,
// and nothing may carry ETH.
import { USDC_BASE } from "./market.mjs";
import { BASE_RPC } from "./feeds.mjs";

const KYBER = "https://aggregator-api.kyberswap.com/base/api/v1";
export const KYBER_ROUTER = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5"; // MetaAggregationRouterV2
export const BASE_CHAIN_ID = 8453;
const USDC_DECIMALS = 6;
// Venues whose quotes failed in onchain simulation for these tokens.
const EXCLUDED_SOURCES = ["frontier-eclp"];
const HEADERS ={ "x-client-id": "basket-base", "content-type": "application/json" };

export const LIMITS = {
  maxTotalUsd: 25_000,     // a demo, not a desk
  minLegUsd: 1,
  maxSlippageBps: 300,
  maxPremiumPct: 5,        // refuse a leg that pays more than 5% over NAV
};

export class TradeError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const isAddress = (a) => /^0x[0-9a-fA-F]{40}$/.test(a);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const toUnits = (usd) => BigInt(Math.round(usd * 10 ** USDC_DECIMALS));
const pad = (hex) => hex.replace(/^0x/, "").padStart(64, "0");

export function approveCall(spender, amount) {
  // approve(address,uint256) for exactly the basket total; never unlimited.
  return { to: USDC_BASE, value: "0x0", data: "0x095ea7b3" + pad(spender) + pad(amount.toString(16)) };
}

async function kyber(path, init) {
  const res = await fetch(KYBER + path, { ...init, headers: HEADERS });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.code !== 0 || !json.data) throw new TradeError(`No route found (${json.message ?? res.status}).`, 502);
  return json.data;
}

async function buildLeg(row, usd, taker, slippageBps) {
  const amountIn = toUnits(usd);
  const q = await kyber(`/routes?tokenIn=${USDC_BASE}&tokenOut=${row.contract}&amountIn=${amountIn}${EXCLUDED_SOURCES.length ? `&excludedSources=${EXCLUDED_SOURCES.join(",")}` : ""}`);
  const summary = q.routeSummary;
  if (!same(summary.tokenIn, USDC_BASE) || !same(summary.tokenOut, row.contract)) throw new TradeError(`Route for ${row.symbol} uses the wrong tokens.`, 502);

  const built = await kyber("/route/build", {
    method: "POST",
    body: JSON.stringify({ routeSummary: summary, sender: taker, recipient: taker, slippageTolerance: slippageBps, deadline: Math.floor(Date.now() / 1000) + 20 * 60 }),
  });
  if (!same(built.routerAddress, KYBER_ROUTER)) throw new TradeError(`Route for ${row.symbol} goes to an unknown router.`, 502);
  if (BigInt(built.amountIn) !== amountIn) throw new TradeError(`Route for ${row.symbol} spends a different amount.`, 502);
  if (BigInt(built.transactionValue || "0") !== 0n) throw new TradeError(`Route for ${row.symbol} asks for ETH.`, 502);
  if (!/^0x[0-9a-fA-F]+$/.test(built.data)) throw new TradeError(`Route for ${row.symbol} came back malformed.`, 502);

  const decimals = row.decimals ?? 8;
  const tokens = Number(built.amountOut) / 10 ** decimals;
  const minTokens = tokens * (1 - slippageBps / 10_000);
  const pricePaid = usd / tokens;
  const premiumPct = (pricePaid / row.price - 1) * 100;
  const venues = [...new Set(summary.route.flat().map((h) => h.exchange))];

  return {
    symbol: row.symbol,
    name: row.name,
    contract: row.contract,
    usd,
    tokens,
    minTokens,
    pricePaid,
    nav: row.price,
    premiumPct,
    venues,
    gas: Number(built.gas),
    call: { to: KYBER_ROUTER, value: "0x0", data: built.data },
  };
}

// legs: [{ symbol, usd }]. Contracts are looked up from the live list by symbol;
// the browser never gets to say which token address to buy.
export async function buildBasketTrade({ legs, taker, slippageBps = 100 }, universe) {
  if (!isAddress(taker ?? "")) throw new TradeError("Connect a wallet first.");
  if (!Array.isArray(legs) || legs.length === 0 || legs.length > 10) throw new TradeError("A basket needs 1 to 10 names.");
  slippageBps = Math.round(Number(slippageBps));
  if (!(slippageBps >= 10 && slippageBps <= LIMITS.maxSlippageBps)) throw new TradeError(`Slippage must be between 0.1% and ${LIMITS.maxSlippageBps / 100}%.`);

  const bySym = new Map(universe.map((u) => [u.symbol, u]));
  const clean = legs.map((l) => {
    const row = bySym.get(String(l.symbol));
    const usd = Math.floor(Number(l.usd) * 100) / 100;
    if (!row) throw new TradeError(`${l.symbol} is not on the live list.`);
    if (!(usd >= LIMITS.minLegUsd)) throw new TradeError(`Each name needs at least $${LIMITS.minLegUsd}.`);
    return { row, usd };
  });
  const totalUsd = clean.reduce((s, l) => s + l.usd, 0);
  if (totalUsd > LIMITS.maxTotalUsd) throw new TradeError(`This demo caps a basket at $${LIMITS.maxTotalUsd.toLocaleString("en-US")}.`);

  const built = [];
  for (const { row, usd } of clean) built.push(await buildLeg(row, usd, taker, slippageBps)); // one at a time, to stay polite to the API

  const blocked = built.filter((l) => l.premiumPct > LIMITS.maxPremiumPct);
  if (blocked.length) {
    throw new TradeError(`${blocked.map((l) => `${l.symbol} would cost ${l.premiumPct.toFixed(1)}% over NAV`).join("; ")}. Try a smaller amount.`, 422);
  }

  const total = clean.reduce((s, l) => s + toUnits(l.usd), 0n);
  const calls = [approveCall(KYBER_ROUTER, total), ...built.map((l) => l.call)];

  // Dry-run the whole basket from the user's own address before they are asked to sign.
  const [usdcBalance, ethBalance] = await Promise.all([
    rpc("eth_call", [{ to: USDC_BASE, data: "0x70a08231" + pad(taker) }, "latest"]).then((h) => BigInt(h)),
    rpc("eth_getBalance", [taker, "latest"]).then((h) => BigInt(h)),
  ]);
  let simulated = false;
  if (usdcBalance >= total) {
    const sim = await rpc("eth_simulateV1", [{ blockStateCalls: [{ calls: calls.map((c) => ({ from: taker, ...c })) }], validation: false }, "latest"]);
    const results = sim[0].calls;
    if (results[0].status !== "0x1") throw new TradeError("Approving USDC failed in a dry run.", 422);
    const failed = built.filter((_, i) => results[i + 1].status !== "0x1");
    if (failed.length) throw new TradeError(`${failed.map((l) => l.symbol).join(", ")} failed in a dry run, so nothing was sent. Try again in a minute or with a smaller amount.`, 422);
    simulated = true;
  }

  return {
    chainId: BASE_CHAIN_ID,
    taker,
    slippageBps,
    totalUsd,
    usdc: USDC_BASE,
    spender: KYBER_ROUTER,
    usdcBalance: Number(usdcBalance) / 10 ** USDC_DECIMALS,
    ethBalance: Number(ethBalance) / 1e18,
    simulated,
    legs: built.map(({ call, ...rest }) => rest),
    calls,
    quotedAt: new Date().toISOString(),
  };
}

async function rpc(method, params) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(BASE_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const json = await res.json();
    if (json.error?.code === -32007 && attempt < 3) { await new Promise((r) => setTimeout(r, 400 * (attempt + 1))); continue; }
    if (json.error) throw new TradeError(`Base RPC error: ${json.error.message}`, 502);
    return json.result;
  }
}
