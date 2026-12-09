# basket

Say what you want to own. basket builds a basket of Coinbase tokenized stocks on Base, priced from the chain, and you buy it from your own wallet.

> "$500 into the companies building AI" → NVDAc, GOOGLc, METAc, MSFTc, ANTc, each with a weight, a one-line reason, a live price, its trading pool and a Buy button.

**Live:** https://basket-on-base.vercel.app

## Three ways to use it

| | How | What you get |
|---|---|---|
| **This site** | Type a request at the top of the page | A basket you can adjust with − and +, then buy in one click from your own wallet |
| **Your AI agent** | Add `https://basket-on-base.vercel.app/mcp` to Claude, ChatGPT or Cursor as a custom connector (MCP server) | Your agent picks the stocks with its own research; basket checks the picks and returns a checkout link |
| **Bankr** | Use the [basket skill](skills/basket/SKILL.md), or paste the lines basket returns | One `buy $X of <contract> on base` line per stock, for a Bankr wallet |

Every route goes through the same check: names must be on the live list, weights add to 100, dollars and tokens come from the onchain price, and thin pools or stale prices are flagged.

**Not investment advice.** Coinbase tokenized stocks are issued by Coinbase Onchain SPV Ltd (ADGM) and are not available to US persons. basket doesn't take orders from the US: the server refuses quotes from US IPs, the page hides buying there, and every buyer confirms they are not a US person. basket never holds keys or money; every trade is signed in the user's own wallet.

## For AI agents

The MCP server has four tools. It holds no keys and returns no transactions.

| Tool | What it does |
|---|---|
| `basket_list_stocks` | Every live stock: price, feed age, official contract, pool depth, price vs NAV |
| `basket_check` | Checks the agent's picks, does the math, flags problems, returns a checkout link and a Bankr prompt |
| `basket_suggest` | A first draft from basket's own picker |
| `basket_quote` | Routes and an onchain dry run for a wallet; nothing is signed |

In Claude Code:

```
claude mcp add --transport http basket https://basket-on-base.vercel.app/mcp
```

Without MCP, the same check is plain HTTP: `POST /api/basket` with `{ "plan": { "picks": [...], "budget_usd": 200 } }`. [`skills/basket/SKILL.md`](skills/basket/SKILL.md) walks through it.

## How it works

1. **Prices.** basket reads every Coinbase stock on Base that has a Chainlink NAV feed (13 today), then reads all their prices from Base in a single Multicall. A feed older than 24 hours counts as stale.
2. **Pools.** DexScreener gives each stock's deepest pool on Base, matched on the official contract only, so look-alike tokens never show up.
3. **The pick.** Claude (when the server has a key) or the built-in rules engine turns the request into names, weights and reasons, from the live list only. The rules engine gives thinner pools smaller slices. The server then drops unknown names, makes the weights add to 100 and works out dollars and tokens itself.
4. **The buy.** The user picks a wallet: any browser extension (EIP-6963) or Sign in with Base. The server returns unsigned calls only.
   - Each stock is routed through KyberSwap. A route is refused if it goes anywhere but Kyber's router, buys anything but the official contract, spends a different amount, asks for ETH, or costs more than 5% over NAV.
   - USDC is approved for the exact total, never unlimited.
   - The whole basket is dry-run from the user's address (`eth_simulateV1`). If any step would fail, nothing is sent.
   - Smart wallets (EIP-5792) sign once; other wallets sign the approval, then each swap.
   - Every call carries basket's Base Builder Code (ERC-8021).
   - Limits: $25,000 per basket, at least $1 per stock, 1% slippage by default and 3% at most.

**Speed.** The stock list is cached for 6 hours and prices for a minute, and Vercel's edge caches the price list, so most visits never wait on Base. The Claude SDK and the MCP server load only when they're used.

## Code

| File | What it does |
|---|---|
| `index.html` | The whole front end: prompt, receipt, weight editing, wallet picker, one-click buy, stock list |
| `src/app.mjs` | Every route (`/api/universe`, `/api/region`, `/api/basket`, `/api/trade`, `/mcp`), caching, the US block |
| `src/feeds.mjs` | Coinbase's stock list and the Multicall price read |
| `src/market.mjs` | DexScreener pools and the manual Buy links |
| `src/planner.mjs` | The rules-engine picker: themes, names, exclusions, budgets, weights |
| `src/agent.mjs` | The Claude picker, and `finalizePlan`, which checks any plan and does the math |
| `src/plans.mjs` | Checks baskets other agents build; checkout links; Bankr prompts |
| `src/mcp.mjs` | The MCP server for agents |
| `src/trade.mjs` | KyberSwap routes, route checks, the dry run, the calls for the wallet |
| `src/base.mjs` | Base constants, the RPC client with fallbacks, the Builder Code, `ApiError` |
| `src/server.mjs`, `api/index.mjs` | Run the same handler locally and on Vercel |
| `skills/basket/SKILL.md` | The agent skill for Bankr and others |

## Run it

```
npm install
npm start        # http://localhost:8765
npm test
```

No keys are needed. Put `ANTHROPIC_API_KEY` in `.env` (see `.env.example`) and Claude picks the baskets; without it, the rules engine does. Set `BASE_RPC` (comma-separated) to use your own Base endpoints.

Deploy with `vercel deploy --prod`. `vercel.json` copies the page into `public/` and sends `/api/*` and `/mcp` to one function that runs the same handler as the local server.
