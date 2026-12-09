// Reads Chainlink NAV feeds on Base for the Coinbase tokenized stocks we verified.
// No dependencies: uses Node's fetch and Base's public JSON-RPC.

export const BASE_RPC = process.env.BASE_RPC || "https://mainnet.base.org";
const COINBASE = "https://api.coinbase.com/v1/tokenized-stocks";

// Basket: 10 of the 13 verified names. Chosen by us, not by any rule from Coinbase.
export const BASKET = ["NVDAc", "AAPLc", "MSFTc", "GOOGLc", "AMZNc", "METAc", "TSLAc", "INTCc", "MSTRc", "SNDKc"];

const SEL_DECIMALS = "0x313ce567"; // decimals()
const SEL_LATEST_ROUND = "0xfeaf968c"; // latestRoundData()

async function rpcCall(to, data, attempt = 0) {
  const res = await fetch(BASE_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
  });
  const json = await res.json();
  if (json.error?.code === -32007 && attempt < 4) {
    // Rate limited by the public RPC: back off and retry.
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    return rpcCall(to, data, attempt + 1);
  }
  if (json.error || !json.result) throw new Error(`eth_call failed for ${to}: ${JSON.stringify(json.error ?? json)}`);
  return json.result;
}

async function fetchAllTokens() {
  const tokens = [];
  let page = null;
  do {
    const url = COINBASE + (page ? `?page_token=${encodeURIComponent(page)}` : "");
    const json = await (await fetch(url)).json();
    tokens.push(...json.tokens);
    page = json.next_page_token;
  } while (page);
  return tokens;
}

async function fetchNavFeeds() {
  const json = await (await fetch(`${COINBASE}/nav-feeds`)).json();
  return json.nav_feeds;
}

async function readFeed(token, feed, now) {
  const decimals = parseInt(await rpcCall(feed.nav_feed_address, SEL_DECIMALS), 16);
  const raw = await rpcCall(feed.nav_feed_address, SEL_LATEST_ROUND);
  const answer = BigInt("0x" + raw.slice(2 + 64, 2 + 128));
  const updatedAtSec = parseInt(raw.slice(2 + 192, 2 + 256), 16);
  return {
    symbol: token.symbol,
    name: token.name,
    icon: token.icon_url ?? null,
    contract: token.contract_address,
    decimals: token.decimals,
    feed: feed.nav_feed_address,
    price: Number(answer) / 10 ** decimals,
    updatedAt: new Date(updatedAtSec * 1000).toISOString(),
    ageMinutes: Math.round((now / 1000 - updatedAtSec) / 60),
  };
}

// Every Coinbase tokenized stock on Base that has a NAV feed, with its live price.
export async function readUniverse(now = Date.now()) {
  const [tokens, feeds] = await Promise.all([fetchAllTokens(), fetchNavFeeds()]);
  const feedByContract = new Map(feeds.map((f) => [f.contract_address.toLowerCase(), f]));
  const priced = tokens.filter((t) => feedByContract.has(t.contract_address.toLowerCase()));
  // The public Base RPC allows about 25 calls a second; two calls per feed, four feeds at a time.
  const out = [];
  for (let i = 0; i < priced.length; i += 4) {
    const batch = priced.slice(i, i + 4);
    out.push(...(await Promise.all(batch.map((t) => readFeed(t, feedByContract.get(t.contract_address.toLowerCase()), now)))));
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

// The fixed index basket, in BASKET order. Throws if a name lost its feed.
export async function readBasketPrices(now = Date.now()) {
  const universe = await readUniverse(now);
  const bySymbol = new Map(universe.map((u) => [u.symbol, u]));
  return BASKET.map((symbol) => {
    const row = bySymbol.get(symbol);
    if (!row) throw new Error(`No NAV feed for basket name ${symbol}`);
    return row;
  });
}
