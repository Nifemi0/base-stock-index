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

Type what you want to own. The server reads every Coinbase stock on Base that has a NAV feed, Claude picks names and weights with a reason for each, and the server checks the picks against the live list and does the dollar and token math from the onchain price.
