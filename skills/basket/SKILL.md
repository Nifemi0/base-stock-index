---
name: basket
description: Build a weighted basket of Coinbase tokenized stocks on Base (NVDAc, GOOGLc, METAc...) from a plain request like "$200 into AI, heavier on chips", checked against live Chainlink NAV prices and pool depth, then buy it from a Bankr wallet or the user's own wallet.
---

# basket: tokenized-stock baskets on Base

basket (https://basket-on-base.vercel.app) knows which Coinbase tokenized stocks are live on Base, what each is worth (Chainlink NAV, read onchain), and how deep each trading pool is. You do the research and pick names and weights; basket checks the picks and does the math.

Not available to US persons. Don't predict prices or call anything investment advice.

## 1. See what can go in a basket

```bash
curl -s https://basket-on-base.vercel.app/api/universe
```

Each entry in `names` has `symbol`, `name`, `contract` (the official token address), `price` (NAV, USD), `ageMinutes` (feed age; over 1440 is stale) and `market` (`dex`, `liquidityUsd`, `priceUsd`). Only these symbols can go in a basket.

## 2. Pick, then have basket check it

```bash
curl -s https://basket-on-base.vercel.app/api/basket \
  -H 'content-type: application/json' \
  -d '{"plan":{"understood":"$200 into AI, heavier on chips","budget_usd":200,"by":"Bankr",
       "picks":[{"symbol":"NVDAc","weight_pct":45,"reason":"Makes the chips most AI runs on."},
                {"symbol":"GOOGLc","weight_pct":35,"reason":"Builds Gemini and rents AI compute."},
                {"symbol":"MSFTc","weight_pct":20,"reason":"Sells AI through Azure and Office."}]}}'
```

The reply has the checked `picks` (weights renormalised to 100, `usd` and `tokens` per name from the NAV), `skipped` (anything not on the list), `warnings` (thin pools: keep each name under about 2% of its pool; stale feeds; pools far from NAV), `checkoutUrl` and `bankr`.

Fix anything in `warnings` and check again before buying. A good basket has 2 to 8 names.

## 3. Buy it

**From a Bankr wallet:** run each line of `bankr.prompt`. Each line buys one leg by its official contract address:

```
buy $90.00 of 0xb20000000000000000000078ee7ce2fE4908108C on base
buy $70.00 of 0xb2000000000000000000002D0BA3164cc74f58B7 on base
buy $40.00 of 0xB200000000000000000000Ab99cFa739E253872B on base
```

Bankr needs location verification before stock buys. `bankr.note` names any leg Bankr may not support.

**From the user's own wallet:** give them `checkoutUrl`. It opens the basket on basket's site. They connect a wallet (any extension, or Sign in with Base), get one quote for every leg with an onchain dry run, and sign once.

## For MCP clients

The same tools are an MCP server at `https://basket-on-base.vercel.app/mcp` (Streamable HTTP): `basket_list_stocks`, `basket_check`, `basket_suggest`, `basket_quote`.
