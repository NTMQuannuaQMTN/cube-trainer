/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Production builds get a strict Content-Security-Policy: the page may only
 * load from its own origin, and media only from same-origin or blob: URLs
 * (local files opened by the user). No connections to other hosts.
 * (Not applied in dev, where Vite needs an inline preamble and HMR socket.)
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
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
  server: { host: "127.0.0.1", port: 4917, strictPort: true },
  preview: { host: "127.0.0.1", port: 4917, strictPort: true },
  build: { sourcemap: true },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
    environment: "node",
  },
});
