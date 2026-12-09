import { test } from "node:test";
import assert from "node:assert/strict";
import { region } from "../src/app.mjs";

const req = (country) => ({ headers: country ? { "x-vercel-ip-country": country } : {} });

test("buying is closed from the US and its territories", () => {
  for (const c of ["US", "us", "PR", "GU", "VI", "AS", "MP", "UM"]) assert.equal(region(req(c)).buyingOpen, false, c);
});

test("buying is open elsewhere, and locally where there is no country header", () => {
  for (const c of ["NG", "GB", "DE", "SG"]) assert.equal(region(req(c)).buyingOpen, true, c);
  assert.deepEqual(region(req(null)), { country: null, buyingOpen: true });
});
