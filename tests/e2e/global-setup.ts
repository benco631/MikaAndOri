import "dotenv/config";
import { execSync } from "node:child_process";
import pg from "pg";

/** Fresh, migrated test database with fictional wedding settings. */
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL || "postgresql://wedding:wedding_dev_password@localhost:5433/wedding_rsvp_test";
  if (!/test/i.test(url)) throw new Error("E2E must run against a test database");
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query(`TRUNCATE "Message", "Guest", "Job", "AuditLog", "UsageCounter", "WebhookEvent", "WeddingSettings", "Campaign", "CampaignRecipient", "RsvpResponse" RESTART IDENTITY CASCADE`);
  // rsvp.spec.ts exercises the legacy chatbot flow; website.spec.ts switches to the website flow.
  await client.query(
    `INSERT INTO "WeddingSettings" (id, "brideName", "groomName", "weddingDate", "weddingTime", "venueName", "venueAddress", "rsvpDeadline", "guestFlow", "updatedAt")
     VALUES (1, 'נועה', 'איתי', '2027-06-10', '19:30', 'גני האירועים', 'רחוב הדוגמה 1', '2027-06-01', 'chatbot', now())`,
  );
  await client.end();
}
