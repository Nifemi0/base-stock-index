// Vercel function: every /api/* request lands here (see vercel.json) and runs the same handler as the local server.
// The page itself is served as a static file from public/, which the build step fills.
export { handler as default } from "../src/app.mjs";
