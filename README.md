# Base Stock Index

An agent-run index of Coinbase tokenized stocks on Base, computed from Chainlink NAV feeds.

**Informational only.** This is not an offer, a recommendation, or investment advice. Not available to US users.

## Status

- NAV feeds verified on Base mainnet: 13 of 14 feeds match Coinbase's published NAV exactly.
- Verified names: ANTc, CRCLc, TSLAc, GOOGLc, SNDKc, MSTRc, INTCc, NVDAc, SPCXc, METAc, MSFTc, AAPLc, AMZNc.
- Feed freshness varies from minutes to about 12 hours. Stale values must be flagged.

## Scope

1. Index engine: one fixed basket of about 10 names, equal-weighted, with a time series.
2. Agent Q&A over index data only. It may draft a rebalance proposal, which a human approves. It never trades.
3. One page with the index chart, constituents with Base contract links, the rebalance rule, and the disclaimer.

## Run the basket agent

```
npm install
ANTHROPIC_API_KEY=... npm start     # http://localhost:8765
```

Type what you want to own. The server reads every Coinbase stock on Base that has a NAV feed, Claude picks names and weights with a reason for each, and the server checks the picks against the live list and does the dollar and token math from the onchain price. Without an API key, a built-in rules engine picks instead.

## Buy the basket in one click

Connect a wallet, tick the eligibility box, get a quote, and buy. The flow is non-custodial: the server only builds unsigned transactions, and your wallet signs them.

- Routes come from the KyberSwap aggregator. The server checks every route before the browser sees it: it must go to Kyber's router, buy the official Coinbase contract, spend exactly the amount asked, carry no ETH, and cost no more than 5% over NAV.
- USDC is approved for the exact basket total, never an unlimited amount.
- The whole basket is dry-run with `eth_simulateV1` from your own address before you are asked to sign. If any leg would revert, nothing is sent.
- Wallets that support EIP-5792 (Coinbase Wallet and other smart wallets) sign the approve and every swap in one go. Other wallets sign each step in turn.
- Limits for this demo: $25,000 per basket, at least $1 per name, and at most 3% slippage (default 1%).
