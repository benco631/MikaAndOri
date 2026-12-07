/**
 * Fill a DEVELOPMENT database with a simulated 300-guest wedding (fictional data),
 * played through the real webhook → worker → engine pipeline in simulator mode.
 *
 *   npx tsx scripts/simulate-wedding.ts --reset [count]
 *
 * Refuses to run in production or in WhatsApp cloud mode.
 */
import "dotenv/config";
import { prisma } from "../src/lib/db";
import { computeStats } from "../src/lib/stats";
import { buildWedding, expectedStats } from "../tests/fixtures/wedding-scenarios";
import { runWedding } from "../tests/fixtures/run-wedding";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run in production");
  if ((process.env.WHATSAPP_MODE ?? "simulator") !== "simulator") throw new Error("Refusing to run unless WHATSAPP_MODE=simulator");
  if (!process.argv.includes("--reset")) throw new Error("This wipes all guests and messages. Re-run with --reset to confirm.");
  const count = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 300);

  await prisma.$executeRawUnsafe(`TRUNCATE "Message", "Guest", "Job", "WebhookEvent", "UsageCounter", "AuditLog" RESTART IDENTITY CASCADE`);
  const before = await prisma.weddingSettings.findUnique({ where: { id: 1 } });
  const guests = buildWedding(count);
  const t0 = Date.now();
  await runWedding(guests, (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`));

  if (before) {
    // runWedding raises the daily limits for the simulation – restore the admin's values.
    const { dailyMessageLimit, dailyReplyLimit, dailyAiCallLimit } = before;
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { dailyMessageLimit, dailyReplyLimit, dailyAiCallLimit } });
  }
  const actual = await computeStats();
  const expected = expectedStats(guests);
  console.log("\nstat                 expected  actual");
  let ok = true;
  for (const [k, v] of Object.entries(expected)) {
    const a = (actual as Record<string, unknown>)[k];
    if (a !== v) ok = false;
    console.log(`${k.padEnd(20)} ${String(v).padStart(8)}  ${String(a).padStart(6)} ${a === v ? "✓" : "✗"}`);
  }
  console.log(ok ? "\nAll dashboard statistics match." : "\nMISMATCH in dashboard statistics!");
  process.exitCode = ok ? 0 : 1;
}

main().finally(() => prisma.$disconnect());
