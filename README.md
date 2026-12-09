# basket

Say what you want to own. Get back a basket of Coinbase tokenized stocks on Base, priced from the chain, and buy it from your own wallet in one click.

> "$500 into the companies building AI" → ANTc 25%, NVDAc 20%, GOOGLc 20%, METAc 20%, MSFTc 15%, each with a one-line reason, a live price, its trading pool, and a Buy button.

**Not investment advice.** Coinbase tokenized stocks are issued by Coinbase Onchain SPV Ltd (ADGM) and are not available to US persons. Every trade is signed in the user's own wallet.

## Run it

```
npm install
npm start        # http://localhost:8765
npm test
```

No keys are needed. Put `ANTHROPIC_API_KEY` in `.env` (see `.env.example`) and Claude picks the baskets; without it, the built-in rules engine picks.

## How it works

1. **The universe.** The server reads every Coinbase stock on Base that has a Chainlink NAV feed (13 today) and reads each price straight from the feed contract. Feeds older than 24 hours are flagged stale.
2. **Market data.** DexScreener supplies each stock's deepest pool on Base, its liquidity and its price, matched on the official contract only, so look-alike tokens never show up.
3. **The pick.** Claude, or the rules engine, turns the request into names, weights and reasons. It sees only the live list. The server then:
   - drops anything not on the list,
   - makes the weights add to 100,
   - works out dollars and tokens from the onchain price,
   - leaves out pools too thin for the order size.
4. **The buy.** The page connects a wallet (EIP-6963) and asks the server for a trade. The server returns unsigned calls only. It never holds keys or funds.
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
| `src/server.mjs` | Serves the page; `GET /api/universe`, `POST /api/basket`, `POST /api/trade` |
| `src/base.mjs` | Base constants, the JSON-RPC client, the stale rule, `ApiError` |
| `src/feeds.mjs` | Coinbase's token list plus Chainlink NAV reads |
| `src/market.mjs` | DexScreener pools and manual Buy links |
| `src/agent.mjs` | Claude picker, and `finalizePlan`, which checks any plan and does the math |
| `src/planner.mjs` | Rules-engine picker: themes, names, exclusions, budgets |
| `src/trade.mjs` | KyberSwap routes, route checks, the dry run, the calls for the wallet |
