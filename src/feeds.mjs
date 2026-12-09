// The universe: every Coinbase tokenized stock on Base that has a Chainlink NAV
// feed, with its live price read straight from the feed contract.
import { rpc } from "./base.mjs";

const COINBASE = "https://api.coinbase.com/v1/tokenized-stocks";
const SEL_DECIMALS = "0x313ce567"; // decimals()
const SEL_LATEST_ROUND = "0xfeaf968c"; // latestRoundData()

const call = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);

async function fetchAllTokens() {
  const tokens = [];
  let page = null;
  do {
    const json = await (await fetch(COINBASE + (page ? `?page_token=${encodeURIComponent(page)}` : ""))).json();
    tokens.push(...json.tokens);
    page = json.next_page_token;
  } while (page);
  return tokens;
}

async function readFeed(token, feed, now) {
  const decimals = parseInt(await call(feed.nav_feed_address, SEL_DECIMALS), 16);
  const raw = await call(feed.nav_feed_address, SEL_LATEST_ROUND);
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

export async function readUniverse(now = Date.now()) {
  const [tokens, { nav_feeds: feeds }] = await Promise.all([fetchAllTokens(), fetch(`${COINBASE}/nav-feeds`).then((r) => r.json())]);
  const feedByContract = new Map(feeds.map((f) => [f.contract_address.toLowerCase(), f]));
  const priced = tokens.filter((t) => feedByContract.has(t.contract_address.toLowerCase()));
  // Two calls per feed, four feeds at a time, to stay under the public RPC's rate limit.
  const out = [];
  for (let i = 0; i < priced.length; i += 4) {
    const batch = priced.slice(i, i + 4);
    out.push(...(await Promise.all(batch.map((t) => readFeed(t, feedByContract.get(t.contract_address.toLowerCase()), now)))));
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}
