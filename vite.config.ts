/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

/**
 * The min2phase two-phase solver (MIT) ships inside cubing.js as a
 * self-contained module. cubing.js's own worker loader doesn't survive a
 * Vite production build under this CSP, so the app runs that module in its
 * own worker (src/training/setupWorker.ts). The path is tied to the exact
 * cubing version pinned in package.json; tests/unit/setup.test.ts fails if
 * it moves.
 */
const MIN2PHASE = fileURLToPath(
  new URL("./node_modules/cubing/dist/lib/cubing/chunks/search-dynamic-solve-3x3x3-6UMZH4WB.js", import.meta.url),
);

/**
 * Production builds get a strict Content-Security-Policy: the page may only
 * load from its own origin, and media only from same-origin or blob: URLs
 * (local files opened by the user); workers only from same-origin scripts.
 * No connections to other hosts.
 * (Not applied in dev, where Vite needs an inline preamble and HMR socket.)
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const cspPlugin = (): Plugin => ({
  name: "local-only-csp",
  apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" }],
});

export default defineConfig({
  plugins: [react(), cspPlugin()],
  resolve: { alias: { min2phase: MIN2PHASE } },
  worker: { format: "es" },
  server: { host: "127.0.0.1", port: 4917, strictPort: true },
  preview: { host: "127.0.0.1", port: 4917, strictPort: true },
  build: { sourcemap: true },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
    environment: "node",
  },
});
