// Where each stock trades on Base: the deepest DEX pool, its price and liquidity,
// and a link that opens a swap from USDC with the amount filled in.
// Data from DexScreener's public API, matched on the official Coinbase contract
// address only, so look-alike tokens never show up.

export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const DEXSCREENER = "https://api.dexscreener.com/tokens/v1/base/";

export async function readMarkets(contracts) {
  const out = new Map();
  for (let i = 0; i < contracts.length; i += 30) {
    const batch = contracts.slice(i, i + 30);
    const res = await fetch(DEXSCREENER + batch.join(","));
    if (!res.ok) throw new Error(`DexScreener ${res.status}`);
    const pairs = await res.json();
    for (const c of batch) {
      const lc = c.toLowerCase();
      const mine = pairs.filter((p) => p.chainId === "base" && p.baseToken?.address?.toLowerCase() === lc);
      if (!mine.length) continue;
      const usdc = mine.filter((p) => p.quoteToken?.address?.toLowerCase() === USDC_BASE.toLowerCase());
      const best = (usdc.length ? usdc : mine).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
      out.set(lc, {
        dex: best.dexId === "aerodrome" || best.dexId === "aero" ? "Aerodrome" : best.dexId === "uniswap" ? "Uniswap" : best.dexId,
        quote: best.quoteToken.symbol,
        priceUsd: Number(best.priceUsd),
        liquidityUsd: usdc.reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0) || (best.liquidity?.usd ?? 0),
        volume24hUsd: mine.reduce((s, p) => s + (p.volume?.h24 ?? 0), 0),
        pairUrl: best.url,
      });
    }
  }
  return out;
}

// A swap link from USDC into `contract` on Base. Uniswap takes the amount in the URL;
// Aerodrome opens with both tokens picked.
export function buyUrl(market, contract, usd) {
  if (market?.dex === "Aerodrome") return `https://aerodrome.finance/swap?from=${USDC_BASE}&to=${contract}`;
  const p = new URLSearchParams({ chain: "base", inputCurrency: USDC_BASE, outputCurrency: contract });
  if (usd) { p.set("exactAmount", usd.toFixed(2)); p.set("exactField", "input"); }
  return `https://app.uniswap.org/swap?${p}`;
}
