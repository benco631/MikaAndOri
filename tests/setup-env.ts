import "dotenv/config";

// Tests always use the test database and local-only providers.
(process.env as Record<string, string>).NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL || "postgresql://wedding:wedding_dev_password@localhost:5433/wedding_rsvp_test";
process.env.WHATSAPP_MODE = "simulator";
process.env.WHATSAPP_LIVE_SEND_APPROVED = "";
process.env.NLU_MODE = "rules";
process.env.WHATSAPP_APP_SECRET = "test-app-secret";
process.env.WHATSAPP_VERIFY_TOKEN = "test-verify-token";
process.env.SESSION_SECRET = "test-session-secret-0123456789abcdefghijklmnop";
process.env.ADMIN_PASSWORD = "test-admin-password";
process.env.ADMIN_PASSWORD_HASH = "";
