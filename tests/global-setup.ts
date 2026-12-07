import "dotenv/config";
import { execSync } from "node:child_process";

/** Apply migrations to the (separate) test database once per test run. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL || "postgresql://wedding:wedding_dev_password@localhost:5433/wedding_rsvp_test";
  if (!/test/i.test(url)) throw new Error("Refusing to run tests against a database whose name does not contain 'test'");
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
}
