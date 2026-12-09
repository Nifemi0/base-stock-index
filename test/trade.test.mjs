import { test } from "node:test";
import assert from "node:assert/strict";
import { approveCall, buildBasketTrade, KYBER_ROUTER } from "../src/trade.mjs";
import { ApiError } from "../src/base.mjs";

const universe = [{ symbol: "NVDAc", contract: "0xb20000000000000000000078ee7ce2fE4908108C", price: 130, decimals: 8 }];
const taker = "0x1111111111111111111111111111111111111111";
const refuses = (input, re) => assert.rejects(buildBasketTrade(input, universe), (e) => e instanceof ApiError && re.test(e.message));

test("approve is for the exact amount, to the known router", () => {
  const c = approveCall(KYBER_ROUTER, 1_000_000_000n);
  assert.equal(c.to, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
  assert.equal(c.value, "0x0");
  assert.equal(c.data.slice(0, 10), "0x095ea7b3");
  assert.equal(c.data.slice(34, 74).toLowerCase(), KYBER_ROUTER.slice(2).toLowerCase());
  assert.equal(BigInt("0x" + c.data.slice(74)), 1_000_000_000n);
});

test("refuses bad trade requests before touching the network", async () => {
  await refuses({ taker: "0x12", legs: [{ symbol: "NVDAc", usd: 5 }] }, /Connect a wallet/);
  await refuses({ taker, legs: [] }, /1 to 10 names/);
  await refuses({ taker, legs: [{ symbol: "FAKEc", usd: 5 }] }, /not on the live list/);
  await refuses({ taker, legs: [{ symbol: "NVDAc", usd: 0.5 }] }, /at least \$1/);
  await refuses({ taker, legs: [{ symbol: "NVDAc", usd: 30_000 }] }, /caps a basket/);
  await refuses({ taker, slippageBps: 5000, legs: [{ symbol: "NVDAc", usd: 5 }] }, /Slippage/);
});

test("builder code suffix matches the Base docs example and ours", async () => {
  const { builderSuffix } = await import("../src/base.mjs");
  assert.equal("0x" + builderSuffix("bc_b7k3p9da"), "0x62635f62376b33703964610b0080218021802180218021802180218021");
  assert.equal(builderSuffix("bc_wg4lsuqm"), "62635f7767346c7375716d0b0080218021802180218021802180218021");
  assert.throws(() => builderSuffix("a,b"));
});
