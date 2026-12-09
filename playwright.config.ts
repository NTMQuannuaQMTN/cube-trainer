import { defineConfig, devices } from "@playwright/test";

/**
 * Browser checks run against the production build served locally by
 * `vite preview` on 127.0.0.1:4917. Uses the locally installed Google Chrome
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
    baseURL: "http://127.0.0.1:4917",
    channel: "chrome",
    trace: "off",
  },
  webServer: {
    command: "npx vite preview --host 127.0.0.1 --port 4917 --strictPort",
    url: "http://127.0.0.1:4917",
    reuseExistingServer: true,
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
