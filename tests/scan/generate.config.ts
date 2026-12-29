import { defineConfig } from "@playwright/test";

/** Only for rendering the frozen tier B fixture images (see generate-tier-b.spec.ts). Not part of the normal test runs. */
export default defineConfig({
  testDir: ".",
  testMatch: "generate-tier-b.spec.ts",
  workers: 1,
  reporter: [["list"]],
  use: { channel: "chrome", deviceScaleFactor: 1 },
});
