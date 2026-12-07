/**
 * Development seed: fictional wedding details + the sample guest list.
 * Run: npm run db:seed   (never run against production data)
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/db";
import { importGuests, parseCsv } from "../src/lib/guests/import";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed in production");
  await prisma.weddingSettings.upsert({
    where: { id: 1 },
    create: { id: 1 },
    update: {},
  });
  const s = await prisma.weddingSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (!s.brideName && !s.groomName) {
    const in60 = new Date(Date.now() + 60 * 86_400_000);
    const deadline = new Date(in60.getTime() - 14 * 86_400_000);
    await prisma.weddingSettings.update({
      where: { id: 1 },
      data: {
        brideName: "נועה",
        groomName: "איתי",
        weddingDate: in60.toISOString().slice(0, 10),
        weddingTime: "19:30",
        venueName: "אולמי הדוגמה",
        venueAddress: "רחוב הדמיון 12, עיר לדוגמה",
        mapsLink: "https://waze.com/ul?q=example",
        rsvpDeadline: deadline.toISOString().slice(0, 10),
        customInviteMessage: "נשמח לחגוג איתכם!",
      },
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
