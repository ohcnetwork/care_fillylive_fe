import { defineConfig, devices } from "@playwright/test";

/** A running care_fe. The tests add this plugin to it, so it needs no setup. */
const CARE_URL = process.env.CARE_URL ?? "http://localhost:4000";

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  workers: 8,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: CARE_URL,
    actionTimeout: 7_000,
    viewport: { width: 1366, height: 768 },
    screenshot: "only-on-failure",
    permissions: ["microphone"],
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        // Here the processor would draw the moving Filly, and slow every test
        // down. Its own test, in character.spec.ts, turns it on.
        "--disable-3d-apis",
      ],
    },
  },
  projects: [
    { name: "setup", testMatch: /setup\/.*\.setup\.ts/ },
    {
      name: "chromium",
      testMatch: /.*\.spec\.ts/,
      dependencies: ["setup"],
      use: { storageState: "tests/.auth/staff.json" },
    },
  ],
});
