// Reads Chainlink NAV feeds on Base for the Coinbase tokenized stocks we verified.
// No dependencies: uses Node's fetch and Base's public JSON-RPC.

export const BASE_RPC = process.env.BASE_RPC || "https://mainnet.base.org";
const COINBASE = "https://api.coinbase.com/v1/tokenized-stocks";

// Basket: 10 of the 13 verified names. Chosen by us, not by any rule from Coinbase.
export const BASKET = ["NVDAc", "AAPLc", "MSFTc", "GOOGLc", "AMZNc", "METAc", "TSLAc", "INTCc", "MSTRc", "SNDKc"];

const SEL_DECIMALS = "0x313ce567"; // decimals()
const SEL_LATEST_ROUND = "0xfeaf968c"; // latestRoundData()

async function rpcCall(to, data) {
  const res = await fetch(BASE_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
  });
  const json = await res.json();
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

// Returns { symbol, contract, price, updatedAt } for each basket name that has a feed.
export async function readBasketPrices(now = Date.now()) {
  const [tokens, feeds] = await Promise.all([fetchAllTokens(), fetchNavFeeds()]);
  const bySymbol = new Map(tokens.map((t) => [t.symbol, t]));
  const feedByContract = new Map(feeds.map((f) => [f.contract_address.toLowerCase(), f]));

  const out = [];
  for (const symbol of BASKET) {
    const token = bySymbol.get(symbol);
    if (!token) throw new Error(`Basket name ${symbol} is not in Coinbase's token list`);
    const feed = feedByContract.get(token.contract_address.toLowerCase());
    if (!feed) throw new Error(`No NAV feed for ${symbol}`);

    const decimals = parseInt(await rpcCall(feed.nav_feed_address, SEL_DECIMALS), 16);
    const raw = await rpcCall(feed.nav_feed_address, SEL_LATEST_ROUND);
    const answer = BigInt("0x" + raw.slice(2 + 64, 2 + 128));
    const updatedAtSec = parseInt(raw.slice(2 + 192, 2 + 256), 16);
    const price = Number(answer) / 10 ** decimals;

    out.push({
      symbol,
      contract: token.contract_address,
      feed: feed.nav_feed_address,
      price,
      updatedAt: new Date(updatedAtSec * 1000).toISOString(),
      ageMinutes: Math.round((now / 1000 - updatedAtSec) / 60),
    });
  }
  return out;
}
