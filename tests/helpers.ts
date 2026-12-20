import { prisma } from "@/lib/db";
import { processWebhookPayload } from "@/lib/whatsapp/webhook";
import { buildInboundButtonPayload, buildInboundTextPayload } from "@/lib/whatsapp/simulator";
import { drainQueue } from "@/lib/queue/handlers";
import { resetRateLimits } from "@/lib/rate-limit";

export async function resetDb(opts: { flow?: "website" | "chatbot" } | unknown = {}) {
  if (!/test/i.test(process.env.DATABASE_URL ?? "")) throw new Error("not a test database");
  // vitest passes its test context when resetDb is used directly as a hook, so only trust a plain {flow}.
  const flow = opts && typeof opts === "object" && "flow" in opts && (opts as { flow?: string }).flow === "chatbot" ? "chatbot" : "website";
  await prisma.$executeRawUnsafe(
    `TRUNCATE "Message", "Guest", "Job", "AuditLog", "UsageCounter", "WebhookEvent", "WeddingSettings", "SystemState", "Campaign", "CampaignRecipient", "RsvpResponse" RESTART IDENTITY CASCADE`,
  );
  await prisma.weddingSettings.create({
    data: {
      id: 1,
      brideName: "נועה",
      groomName: "איתי",
      weddingDate: "2027-06-10",
      weddingTime: "19:30",
      venueName: "גני האירועים",
      venueAddress: "רחוב הדוגמה 1, תל אביב",
      mapsLink: "https://waze.com/ul?q=example",
      rsvpDeadline: "2027-06-01",
      childrenInvited: true,
      guestFlow: flow,
      // Most tests are not about the transportation question; tests/integration/rsvp-questions.test.ts enables it.
      transportRequired: false,
    },
  });
  resetRateLimits();
}

export async function createGuest(data: Partial<Parameters<typeof prisma.guest.create>[0]["data"]> = {}) {
  return prisma.guest.create({
    data: { fullName: "דנה כהן", phone: "+972501234567", consentStatus: "GRANTED", ...data },
  });
}

/** Simulate the guest sending a text and let the worker process everything. */
export async function guestSays(phone: string, text: string) {
  const r = await processWebhookPayload(buildInboundTextPayload(phone, text));
  await flushAll();
  return r;
}

export async function guestPresses(phone: string, buttonId: string, title = "button") {
  const r = await processWebhookPayload(buildInboundButtonPayload(phone, buttonId, title));
  await flushAll();
  return r;
}

/** Repeatedly make every pending job due now (skipping simulated delays) and drain, until nothing is left. */
export async function flushAll(maxRounds = 10) {
  let total = 0;
  for (let i = 0; i < maxRounds; i++) {
    const { count } = await prisma.job.updateMany({ where: { status: { in: ["PENDING", "FAILED"] } }, data: { runAt: new Date(0) } });
    if (count === 0) break;
    total += await drainQueue();
  }
  return total;
}

export async function outbound(guestId: string) {
  return prisma.message.findMany({ where: { guestId, direction: "OUTBOUND" }, orderBy: { createdAt: "asc" } });
}
