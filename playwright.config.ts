import { defineConfig, devices } from "@playwright/test";
import "dotenv/config";

const PORT = 3100;
const TEST_DB = process.env.TEST_DATABASE_URL || "postgresql://wedding:wedding_dev_password@localhost:5433/wedding_rsvp_test";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  globalSetup: "./tests/e2e/global-setup.ts",
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "he-IL",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: TEST_DB,
      WHATSAPP_MODE: "simulator",
      WHATSAPP_LIVE_SEND_APPROVED: "",
      NLU_MODE: "rules",
      ADMIN_PASSWORD: "e2e-admin-password",
      ADMIN_PASSWORD_HASH: "",
      SESSION_SECRET: "e2e-session-secret-0123456789abcdefghijklmnop",
      WHATSAPP_APP_SECRET: "e2e-app-secret",
      WHATSAPP_VERIFY_TOKEN: "e2e-verify",
      APP_BASE_URL: `http://localhost:${PORT}`,
      // Test photos never mix with the real ones in data/uploads/photos.
      PHOTO_DIR: "test-results/e2e-photos",
    },
  },
});
