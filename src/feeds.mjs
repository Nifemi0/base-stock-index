// The universe: every Coinbase tokenized stock on Base that has a Chainlink NAV
// feed, with its live price read straight from the feed contract.
import { rpc, pad32 } from "./base.mjs";

const COINBASE = "https://api.coinbase.com/v1/tokenized-stocks";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11"; // same address on every EVM chain
const SEL_DECIMALS = "313ce567"; // decimals()
const SEL_LATEST_ROUND = "feaf968c"; // latestRoundData()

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

// Every Coinbase stock that has a NAV feed, with the feed address. No prices yet.
export async function listTokens() {
  const [tokens, { nav_feeds: feeds }] = await Promise.all([fetchAllTokens(), fetch(`${COINBASE}/nav-feeds`).then((r) => r.json())]);
  const feedByContract = new Map(feeds.map((f) => [f.contract_address.toLowerCase(), f.nav_feed_address]));
  return tokens
    .filter((t) => feedByContract.has(t.contract_address.toLowerCase()))
    .map((t) => ({ ...t, feed: feedByContract.get(t.contract_address.toLowerCase()) }));
}

// Many 4-byte calls in one eth_call through Multicall3.aggregate3((address,bool,bytes)[]).
// Returns each call's return data as hex (no 0x), or null if that call failed.
export async function multicall(calls) {
  const n = calls.length;
  const head = calls.map((_, i) => pad32((n * 32 + i * 160).toString(16)));
  // Each Call3 is 5 words: target, allowFailure, offset to bytes (0x60), bytes length (4), selector padded.
  const body = calls.map(({ to, sel }) => pad32(to) + pad32("1") + pad32("60") + pad32("4") + sel.padEnd(64, "0"));
  const data = "0x82ad56cb" + pad32("20") + pad32(n.toString(16)) + head.join("") + body.join("");
  const hex = (await rpc("eth_call", [{ to: MULTICALL3, data }, "latest"])).slice(2);
  const word = (byte) => hex.slice(byte * 2, byte * 2 + 64);
  const at = (byte) => parseInt(word(byte), 16);
  const base = at(0) + 32; // start of the Result[] offsets
  return calls.map((_, i) => {
    const tuple = base + at(base + i * 32);
    if (at(tuple) !== 1) return null;
    const bytes = tuple + at(tuple + 32);
    return hex.slice((bytes + 32) * 2, (bytes + 32 + at(bytes)) * 2);
  });
}

// Live NAV for each token: decimals() and latestRoundData() for every feed, in one RPC call.
export async function readPrices(tokens, now = Date.now()) {
  const out = await multicall(tokens.flatMap((t) => [{ to: t.feed, sel: SEL_DECIMALS }, { to: t.feed, sel: SEL_LATEST_ROUND }]));
  const rows = [];
  tokens.forEach((t, i) => {
    const [dec, round] = [out[2 * i], out[2 * i + 1]];
    if (!dec || !round) return; // a feed that didn't answer is left off the list
    const decimals = parseInt(dec, 16);
    const updatedAtSec = parseInt(round.slice(192, 256), 16);
    rows.push({
      symbol: t.symbol,
      name: t.name,
      icon: t.icon_url ?? null,
      contract: t.contract_address,
      decimals: t.decimals,
      feed: t.feed,
      price: Number(BigInt("0x" + round.slice(64, 128))) / 10 ** decimals,
      updatedAt: new Date(updatedAtSec * 1000).toISOString(),
      ageMinutes: Math.round((now / 1000 - updatedAtSec) / 60),
    });
  });
  return rows.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export async function readUniverse(now = Date.now()) {
  return readPrices(await listTokens(), now);
}
