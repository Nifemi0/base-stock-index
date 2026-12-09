// Shared pieces: Base chain constants, a JSON-RPC client, and the error type the
// server turns into an HTTP status.

// BASE_RPC can list several endpoints, comma-separated; they are tried in order.
export const BASE_RPCS = (process.env.BASE_RPC || "https://mainnet.base.org,https://base-rpc.publicnode.com,https://base.drpc.org")
  .split(",").map((s) => s.trim()).filter(Boolean);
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

// Base JSON-RPC over public endpoints. They rate-limit (mainnet.base.org allows about 25 calls a second
// and answers -32007), and from shared cloud IPs they sometimes answer with no result at all. Those
// are worth retrying, on the next endpoint after a short pause; a real JSON-RPC error is not.
const RATE_LIMITED = new Set([-32007, -32005, 429]);

export async function rpc(method, params) {
  let last = "no result";
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = BASE_RPCS[attempt % BASE_RPCS.length];
    if (attempt >= BASE_RPCS.length) await new Promise((r) => setTimeout(r, 300 * attempt));
    let json;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(10_000),
      });
      json = await res.json();
    } catch (e) {
      last = e.message;
      continue;
    }
    if (json.error && !RATE_LIMITED.has(json.error.code)) throw new ApiError(`Base RPC ${method} failed: ${json.error.message}`, 502);
    if (!json.error && json.result !== undefined) return json.result;
    last = json.error?.message ?? "no result";
  }
  throw new ApiError(`Base RPC ${method} failed: ${last}`, 502);
}

export const pad32 = (hex) => hex.replace(/^0x/, "").padStart(64, "0");
