// Shared pieces: Base chain constants, a JSON-RPC client, and the error type the
// server turns into an HTTP status.

export const BASE_RPC = process.env.BASE_RPC || "https://mainnet.base.org";
export const BASE_CHAIN_ID = 8453;
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const USDC_DECIMALS = 6;

// A NAV feed older than this is stale: shown with a flag, left out of baskets unless asked for by name.
export const STALE_AFTER_MINUTES = 24 * 60;
export const isStale = (ageMinutes) => ageMinutes > STALE_AFTER_MINUTES;

// An error with a message safe to show the user and the HTTP status to send it with.
export class ApiError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Base JSON-RPC. The public endpoint allows about 25 calls a second and answers
// -32007 when you go over, so back off and retry a few times.
export async function rpc(method, params, attempt = 0) {
  const res = await fetch(BASE_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error?.code === -32007 && attempt < 4) {
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    return rpc(method, params, attempt + 1);
  }
  if (json.error || json.result === undefined) throw new ApiError(`Base RPC ${method} failed: ${json.error?.message ?? "no result"}`, 502);
  return json.result;
}

export const pad32 = (hex) => hex.replace(/^0x/, "").padStart(64, "0");
