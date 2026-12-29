import { defineConfig, devices } from "@playwright/test";

/**
 * E2E_PORT picks another port (default 4917). With it set, an already running
 * server is never reused, so the run is sure to test `vite preview` of the build.
 */
const PORT = process.env.E2E_PORT ?? "4917";
const ORIGIN = `http://127.0.0.1:${PORT}`;

/**
 * Browser checks run against the production build served locally by
 * `vite preview` on 127.0.0.1:4917 (or E2E_PORT). Uses the locally installed Google Chrome
 * (channel "chrome") with throwaway profiles; no remote services.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: ORIGIN,
    channel: "chrome",
    trace: "off",
  },
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: ORIGIN,
    reuseExistingServer: !process.env.E2E_PORT,
    timeout: 30_000,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 1440, height: 900 } } },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"], channel: "chrome" },
    },
  ],
});
