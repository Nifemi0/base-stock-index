// Rules-based basket picker. Used when the server has no Claude credentials,
// and returns the same plan shape as the Claude agent so the rest of the
// pipeline (finalizePlan, the receipt) does not care which one ran.
import { isStale } from "./base.mjs";

// What each stock is, in plain words, by theme. A reason is picked from the
// first theme the request matched; "base" is the fallback.
export const PROFILES = {
  AAPLc: { aliases: ["apple", "aapl", "iphone"], tags: ["bigtech", "consumer", "tech"],
    why: { base: "Apple sells the iPhone, Mac and services to over a billion people.", consumer: "The iPhone maker, with one of the largest consumer businesses in the world." } },
  AMZNc: { aliases: ["amazon", "amzn", "aws"], tags: ["bigtech", "cloud", "ai", "consumer", "tech"],
    why: { base: "Amazon runs the biggest online store and AWS, the largest cloud.", ai: "AWS rents out the computing power many AI companies train and run models on.", cloud: "AWS is the largest cloud provider." } },
  ANTc: { aliases: ["anthropic", "claude"], tags: ["ai", "private", "tech"],
    why: { base: "Anthropic builds the Claude AI models.", ai: "Anthropic builds frontier AI models, so it is a direct bet on AI itself.", private: "A private AI lab you normally can't buy shares in." } },
  CRCLc: { aliases: ["circle", "crcl", "usdc"], tags: ["crypto", "fintech", "stablecoin"],
    why: { base: "Circle issues USDC, one of the two largest stablecoins.", crypto: "Circle issues USDC, so it grows as more money moves onchain.", fintech: "A payments company built on the USDC stablecoin." } },
  GOOGLc: { aliases: ["google", "alphabet", "googl", "youtube"], tags: ["bigtech", "ai", "cloud", "tech", "social"],
    why: { base: "Alphabet owns Google Search, YouTube and Google Cloud.", ai: "Google builds the Gemini models and its own AI chips.", cloud: "Google Cloud is the third-largest cloud provider." } },
  INTCc: { aliases: ["intel", "intc"], tags: ["chips", "tech"],
    why: { base: "Intel designs and makes processors, and runs its own chip factories.", chips: "One of the few companies that both designs and manufactures chips." } },
  METAc: { aliases: ["meta", "facebook", "instagram", "whatsapp"], tags: ["bigtech", "ai", "social", "tech"],
    why: { base: "Meta owns Facebook, Instagram and WhatsApp.", ai: "Meta spends heavily on AI and releases its own Llama models.", social: "The largest social media company, paid for by ads." } },
  MSFTc: { aliases: ["microsoft", "msft", "azure", "windows"], tags: ["bigtech", "ai", "cloud", "software", "tech"],
    why: { base: "Microsoft sells Windows, Office and the Azure cloud.", ai: "Microsoft puts AI into Office and Azure and backs OpenAI.", cloud: "Azure is the second-largest cloud provider." } },
  MSTRc: { aliases: ["strategy", "microstrategy", "mstr", "saylor"], tags: ["bitcoin", "crypto"],
    why: { base: "Strategy holds bitcoin as its main asset.", bitcoin: "Strategy's main asset is bitcoin, so its shares tend to move with it." } },
  NVDAc: { aliases: ["nvidia", "nvda"], tags: ["chips", "ai", "tech"],
    why: { base: "NVIDIA designs the GPUs most AI models are trained on.", chips: "The largest chip designer by value; its GPUs fill AI data centers." } },
  SNDKc: { aliases: ["sandisk", "sndk"], tags: ["chips", "storage", "tech"],
    why: { base: "Sandisk makes flash memory and storage.", chips: "A memory-chip maker; AI data centers need a lot of fast storage." } },
  SPCXc: { aliases: ["spacex", "space x", "starlink"], tags: ["space", "private", "tech"],
    why: { base: "SpaceX launches rockets and runs the Starlink satellite network.", private: "A private company you normally can't buy shares in." } },
  TSLAc: { aliases: ["tesla", "tsla", "elon"], tags: ["ev", "consumer", "tech", "ai"],
    why: { base: "Tesla makes electric cars and batteries.", ai: "Tesla is betting on self-driving cars and robots.", ev: "The largest electric car maker by value." } },
};

// Words people use, mapped to themes.
const THEMES = {
  ai: ["ai", "a.i.", "artificial intelligence", "machine learning", "llm", "llms", "models", "agents"],
  chips: ["chip", "chips", "semiconductor", "semiconductors", "gpu", "gpus", "silicon", "memory", "data center", "data centers"],
  cloud: ["cloud", "data center", "data centers", "servers", "infrastructure"],
  bigtech: ["big tech", "megacap", "mega cap", "magnificent", "mag 7", "faang", "tech giants", "blue chip", "blue chips"],
  crypto: ["crypto", "onchain", "on-chain", "blockchain", "web3", "stablecoin", "stablecoins"],
  bitcoin: ["bitcoin", "btc"],
  stablecoin: ["stablecoin", "stablecoins", "usdc"],
  fintech: ["fintech", "payments", "finance"],
  consumer: ["consumer", "shopping", "retail", "phones", "e-commerce", "ecommerce"],
  social: ["social", "social media", "ads", "advertising"],
  space: ["space", "rockets", "rocket", "satellites", "satellite"],
  ev: ["ev", "evs", "electric cars", "electric vehicles", "cars", "self-driving", "robotaxi"],
  private: ["pre-ipo", "pre ipo", "private", "private companies", "ipo"],
  storage: ["storage", "flash", "memory"],
  software: ["software", "enterprise"],
  tech: ["tech", "technology"],
};
const THEME_LABEL = {
  ai: "AI", chips: "chip", cloud: "cloud", bigtech: "big tech", crypto: "crypto", bitcoin: "bitcoin", stablecoin: "stablecoin",
  fintech: "fintech", consumer: "consumer", social: "social media", space: "space", ev: "electric car", private: "pre-IPO",
  storage: "storage", software: "software", tech: "tech",
};

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (text, word) => new RegExp(`(^|[^a-z0-9])${esc(word)}($|[^a-z0-9])`).test(text);

export function parseRequest(raw) {
  let text = ` ${raw.toLowerCase().replace(/[’']/g, "'")} `;

  let budget = null;
  const money = text.match(/\$\s?([\d,]+(?:\.\d+)?)\s*(k|m)?\b/) || text.match(/\b([\d,]+(?:\.\d+)?)\s*(k|m)?\s*(?:dollars|usd|usdc|bucks)\b/);
  if (money) {
    budget = Number(money[1].replace(/,/g, "")) * (money[2] === "k" ? 1e3 : money[2] === "m" ? 1e6 : 1);
    text = text.replace(money[0], " ");
  }

  let count = null;
  const cnt = text.match(/\b(?:top\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:names|stocks|companies|picks|holdings)\b/) || text.match(/\btop\s+(\d+|three|four|five|six|seven|eight)\b/);
  if (cnt) count = Number(NUM_WORDS[cnt[1]] ?? cnt[1]);

  const equal = /\bequal(ly)?[\s-]*weight|\bequal\b|\bsame amount\b|\bevenly\b/.test(text);

  // Exclusions: "no Tesla", "but not chips", "nothing that's mostly a chip company", "avoid crypto".
  // "without holding bitcoin" means exposure *to* bitcoin, so it is not an exclusion.
  const excluded = { symbols: new Set(), tags: new Set() };
  const exRe = /\b(?:no|not|except|excluding|exclude|avoid|skip|minus|nothing that'?s(?:\s+mostly)?(?:\s+an?)?|without(?!\s+(?:holding|owning|buying|touching|having)))\s+([a-z0-9 .&'-]{1,40}?)(?=[,.;!?]|\s+(?:and|but|or|with|for|in|into)\s|\s*$)/g;
  for (const m of [...text.matchAll(exRe)]) {
    const seg = ` ${m[1]} `;
    for (const [sym, p] of Object.entries(PROFILES)) if (p.aliases.some((a) => has(seg, a))) excluded.symbols.add(sym);
    for (const [tag, words] of Object.entries(THEMES)) if (words.some((w) => has(seg, w))) excluded.tags.add(tag);
    text = text.replace(m[0], " ");
  }

  const named = Object.entries(PROFILES).filter(([, p]) => p.aliases.some((a) => has(text, a))).map(([s]) => s);
  const themes = Object.entries(THEMES).filter(([, words]) => words.some((w) => has(text, w))).map(([t]) => t);
  return { budget, count, equal, excluded, named, themes };
}

// Rounds weights to whole multiples of `step` that still add to 100.
export function roundWeights(raw, step = 5) {
  const total = raw.reduce((s, x) => s + x, 0);
  if (100 / raw.length < step) step = 1;
  const exact = raw.map((x) => (x / total) * (100 / step));
  const floors = exact.map(Math.floor);
  let left = 100 / step - floors.reduce((s, x) => s + x, 0);
  exact.map((x, i) => [x - floors[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) floors[i]++; });
  return floors.map((x) => x * step);
}

export function planBasket(request, universe) {
  const q = parseRequest(request);
  const bySym = new Map(universe.map((u) => [u.symbol, u]));
  const stale = (u) => isStale(u.ageMinutes);
  const liq = (u) => u.market?.liquidityUsd ?? 0;
  const skipped = [];

  const banned = (sym) => q.excluded.symbols.has(sym) || PROFILES[sym]?.tags.some((t) => q.excluded.tags.has(t));
  for (const sym of q.excluded.symbols) if (bySym.has(sym)) skipped.push({ symbol: sym, reason: "You asked to leave it out." });

  const candidates = universe.filter((u) => PROFILES[u.symbol] && !banned(u.symbol));
  const score = (u) => {
    if (q.named.includes(u.symbol)) return 10;
    const tags = PROFILES[u.symbol].tags;
    // A theme central to the company counts more than a side business.
    return q.themes.reduce((s, t) => { const i = tags.indexOf(t); return s + (i < 0 ? 0 : i === 0 ? 3 : i === 1 ? 2 : 1); }, 0);
  };

  let note = "";
  let pool = candidates.map((u) => ({ u, s: score(u) })).filter((x) => x.s > 0);
  const broad = pool.length === 0;
  if (broad) {
    // Nothing matched a theme: build a broad basket from the deepest markets.
    pool = candidates.map((u) => ({ u, s: 1 }));
    if (q.themes.length || q.named.length) {
      note = "Nothing on the list matched that exactly, so this is a broad basket of the most traded names that fit.";
    } else if (!/starter|broad|diversif|anything|mix|general|spread|whatever|surprise/i.test(request)) {
      note = "I didn't spot a theme or a company in that, so this is a broad basket of the most traded names. Try naming a sector, like AI or chips.";
    }
  }

  for (const x of pool) {
    if (stale(x.u) && !q.named.includes(x.u.symbol)) skipped.push({ symbol: x.u.symbol, reason: "Its price feed is more than a day old." });
  }
  pool = pool.filter((x) => !stale(x.u) || q.named.includes(x.u.symbol));

  // Bigger budgets avoid pools too thin to fill the order without moving the price.
  if (q.budget) {
    for (const x of pool) {
      const depth = liq(x.u);
      if (depth > 0 && q.budget / Math.max(pool.length, 1) > depth * 0.02 && !q.named.includes(x.u.symbol)) {
        skipped.push({ symbol: x.u.symbol, reason: `Its trading pool on Base is too thin for this size (about $${Math.round(depth / 1000)}k).` });
        x.thin = true;
      }
    }
    pool = pool.filter((x) => !x.thin);
  }

  pool.sort((a, b) => b.s - a.s || liq(b.u) - liq(a.u));
  const want = q.count ?? (broad ? 5 : Math.min(6, Math.max(2, pool.filter((x) => x.s >= pool[0]?.s - 1).length)));
  const chosen = pool.slice(0, Math.max(1, want));
  if (chosen.length === 0) return { understood: request, budget_usd: q.budget, picks: [], skipped, note: "No stock on the list fits this request." };
  if (q.count && chosen.length < q.count) note ||= `Only ${chosen.length} names on the list fit, not ${q.count}.`;

  // Weight = how well it fits the request x how deep its pool is. Depth is relative to the
  // basket's median pool and dampened (square root, clamped), so a thin pool gets a smaller
  // slice to buy (less price impact) without one deep pool swallowing the basket.
  const allSame = chosen.every((x) => x.s === chosen[0].s);
  const depths = chosen.map((x) => liq(x.u)).filter((d) => d > 0).sort((a, b) => a - b);
  const median = depths.length ? depths[Math.floor(depths.length / 2)] : 0;
  const depthFactor = (u) => (!median ? 1 : liq(u) > 0 ? Math.min(1.6, Math.max(0.6, Math.sqrt(liq(u) / median))) : 0.6);
  const weights = roundWeights(chosen.map((x) => (q.equal ? 1 : (allSame ? 1 : x.s + 1) * depthFactor(x.u))));
  const top = Math.max(...weights), topSym = chosen[weights.indexOf(top)].u.symbol;

  const mainTheme = q.themes.find((t) => chosen.some((x) => PROFILES[x.u.symbol].tags.includes(t)));
  const picks = chosen.map((x, i) => {
    const p = PROFILES[x.u.symbol];
    const tag = q.themes.find((t) => p.tags.includes(t) && p.why[t]);
    return { symbol: x.u.symbol, weight_pct: weights[i], reason: p.why[tag] ?? p.why.base };
  });

  const short = (s) => bySym.get(s)?.name.split(/[ ,.]/)[0] ?? s;
  const label = mainTheme ? THEME_LABEL[mainTheme] : q.named.length ? null : "broad";
  const out = q.excluded.symbols.size || q.excluded.tags.size
    ? `, leaving out ${[...[...q.excluded.symbols].map(short), ...[...q.excluded.tags].map((t) => `${THEME_LABEL[t]} names`)].join(" and ")}` : "";
  const what = label
    ? `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label} basket of ${chosen.length} name${chosen.length > 1 ? "s" : ""}`
    : `a basket of ${chosen.map((x) => short(x.u.symbol)).join(" and ")}`;
  const lead = q.budget ? `$${q.budget.toLocaleString("en-US")} in ${what}` : what[0].toUpperCase() + what.slice(1);
  const understood = `${lead}${out}${q.equal ? ", equal weight" : allSame ? ", weighted by pool depth" : ", weighted by fit and pool depth"}.`;

  if (!note) {
    const thinnest = chosen.map((x) => x.u).filter((u) => liq(u) > 0).sort((a, b) => liq(a) - liq(b))[0];
    if (thinnest && liq(thinnest) < 200_000) note = `${thinnest.symbol} trades in a small pool on Base (about $${Math.round(liq(thinnest) / 1000)}k), so buy it in small pieces.`;
    else if (top >= 40) note = `${topSym} is ${top}% of the basket, so this basket moves mostly with it.`;
    else note = "Prices come from each stock's NAV feed on Base; the price you pay on an exchange can differ a little.";
  }
  return { understood, budget_usd: q.budget, picks, skipped, note };
}
