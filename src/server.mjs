// Local server: `npm start`, then open http://localhost:8765. On Vercel, api/index.mjs serves the same handler.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
// Load ANTHROPIC_API_KEY (and anything else) from .env if it exists. .env is gitignored.
try { process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url))); } catch {}

const { handler } = await import("./app.mjs");
const PORT = Number(process.env.PORT || 8765);
createServer(handler).listen(PORT, () => console.log(`basket on http://localhost:${PORT}`));
