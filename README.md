# basket

Say what you want to own. Get back a basket of Coinbase tokenized stocks on Base, priced from the chain, and buy it from your own wallet in one click.

> "$500 into the companies building AI" → ANTc 25%, NVDAc 20%, GOOGLc 20%, METAc 20%, MSFTc 15%, each with a one-line reason, a live price, its trading pool, and a Buy button.

**Live:** https://basket-on-base.vercel.app

**Not investment advice.** Coinbase tokenized stocks are issued by Coinbase Onchain SPV Ltd (ADGM) and are not available to US persons. basket does not take orders from the US: the server refuses quotes from US IPs, the page hides buying there, and every buyer confirms they are not a US person. Every trade is signed in the user's own wallet.

## Run it

```
npm install
npm start        # http://localhost:8765
npm test
```

No keys are needed. Put `ANTHROPIC_API_KEY` in `.env` (see `.env.example`) and Claude picks the baskets; without it, the built-in rules engine picks.

Deploy with `vercel deploy --prod`. `vercel.json` copies the page into `public/` and sends `/api/*` to `api/index.mjs`, which runs the same handler as the local server. Base RPC calls fall back across public endpoints; set `BASE_RPC` (comma-separated) to use your own.

## For AI agents

Your own agent can do the research, on its own credits. Add basket as an MCP server:

```
https://basket-on-base.vercel.app/mcp
```

| Tool | What it does |
|---|---|
| `basket_list_stocks` | Every live stock: NAV, feed age, official contract, pool depth, price vs NAV |
| `basket_check` | Checks the agent's picks, does the math, flags thin pools and stale feeds, returns a checkout link and a Bankr prompt |
| `basket_suggest` | A first draft from basket's rules engine |
| `basket_quote` | Routes and an onchain dry run for a wallet, nothing signed |

The checkout link opens the basket on the site, where the user's own wallet signs. The Bankr prompt buys each leg from a Bankr wallet by official contract address. [`skills/basket/SKILL.md`](skills/basket/SKILL.md) is the same flow as a skill for Bankr and other agents, over plain HTTP (`POST /api/basket` with `{ "plan": … }`).

The MCP server holds no keys and returns no transactions.

## How it works

1. **The universe.** The server reads every Coinbase stock on Base that has a Chainlink NAV feed (13 today) and reads each price straight from the feed contract. Feeds older than 24 hours are flagged stale.
2. **Market data.** DexScreener supplies each stock's deepest pool on Base, its liquidity and its price, matched on the official contract only, so look-alike tokens never show up.
3. **The pick.** Claude, or the rules engine, turns the request into names, weights and reasons. It sees only the live list. The server then:
   - drops anything not on the list,
   - makes the weights add to 100 (the rules engine weights by fit and pool depth, so thin pools get smaller slices; the user can move weights with − and + on the receipt),
   - works out dollars and tokens from the onchain price,
   - leaves out pools too thin for the order size.
4. **The buy.** The user picks a wallet: any installed extension (EIP-6963) or Sign in with Base (Base Account, no extension). The page asks the server for a trade. The server returns unsigned calls only. It never holds keys or funds.
   - Each stock is routed through KyberSwap. A route is refused if it:
     - goes anywhere but Kyber's router,
     - buys anything but the official contract,
     - spends a different amount than asked,
     - asks for ETH,
     - or costs more than 5% over NAV.
   - USDC is approved for the exact basket total, never an unlimited amount.
   - The whole basket is dry-run with `eth_simulateV1` from the user's own address. If any leg would fail, nothing is sent.
   - Wallets with EIP-5792 (Coinbase Wallet and other smart wallets) sign everything in one prompt. Other wallets sign the approve, then each swap.
   - Demo limits: $25,000 per basket, at least $1 per name, slippage 1% by default and 3% at most.

## Code

| File | What it does |
|---|---|
| `index.html` | The whole front end: prompt, receipt, one-click buy, the shelf |
| `src/app.mjs` | The request handler: `GET /api/universe`, `GET /api/region`, `POST /api/basket`, `POST /api/trade`, and the US block |
| `src/mcp.mjs` | The MCP server for agents |
| `src/plans.mjs` | Checks baskets other agents build; checkout links; Bankr prompts |
| `skills/basket/SKILL.md` | The agent skill (Bankr and others) |
| `src/server.mjs` | Local server around the handler |
| `api/index.mjs` | Vercel function around the same handler |
| `src/base.mjs` | Base constants, the JSON-RPC client, the stale rule, `ApiError` |
| `src/feeds.mjs` | Coinbase's token list plus Chainlink NAV reads |
| `src/market.mjs` | DexScreener pools and manual Buy links |
| `src/agent.mjs` | Claude picker, and `finalizePlan`, which checks any plan and does the math |
| `src/planner.mjs` | Rules-engine picker: themes, names, exclusions, budgets |
| `src/trade.mjs` | KyberSwap routes, route checks, the dry run, the calls for the wallet |
