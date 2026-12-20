/**
 * Development seed: fictional wedding details + the sample guest list.
 * Run: npm run db:seed   (never run against production data)
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/db";
import { importGuests, parseCsv } from "../src/lib/guests/import";
import { WEDDING_DETAILS } from "../src/lib/wedding-details";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed in production");
  await prisma.weddingSettings.upsert({
    where: { id: 1 },
    create: { id: 1 },
    update: {},
  });
  const s = await prisma.weddingSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (!s.brideName && !s.groomName) {
    // The real wedding details. Time, address and RSVP deadline are set in Settings – never invented.
    await prisma.weddingSettings.update({
      where: { id: 1 },
      data: { ...WEDDING_DETAILS, customInviteMessage: "נשמח לחגוג איתכם!" },
    });
  }
  const report = await importGuests(parseCsv(readFileSync("samples/guests-sample.csv", "utf8")));
  console.log("Seeded settings and sample guests:", report);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
