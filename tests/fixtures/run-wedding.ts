/**
 * Plays a simulated wedding through the real pipeline:
 * import → invitations → (simulated) delivery → guest replies as signed-shape
 * webhooks → worker → engine → replies. Replies are sent round by round
 * (every guest's 1st message, then every guest's 2nd…) like real traffic.
 */
import { prisma } from "@/lib/db";
import { sendInvitations } from "@/lib/invitations";
import { runOnce } from "@/lib/queue/handlers";
import { processWebhookPayload } from "@/lib/whatsapp/webhook";
import {
  buildInboundButtonPayload,
  buildInboundTemplateButtonPayload,
  buildInboundTextPayload,
  setSimulatedUndeliverable,
} from "@/lib/whatsapp/simulator";
import { CONFIRM_BUTTONS, RSVP_BUTTONS } from "@/lib/conversation/messages";
import type { SimGuest, Step } from "./wedding-scenarios";

/** The Hebrew title WhatsApp shows (and sends back) for each button id. */
const TITLE = new Map([...RSVP_BUTTONS, ...CONFIRM_BUTTONS].map((b) => [b.id as string, b.title]));

/** Several concurrent workers, like a scaled worker deployment (SKIP LOCKED + per-guest row locks). */
async function drain(workers = 4) {
  await Promise.all(
    Array.from({ length: workers }, async (_, w) => {
      for (let i = 0; i < 1000; i++) if ((await runOnce(`sim-${w}`, 25)) === 0) return;
    }),
  );
}

async function flush(rounds = 20) {
  for (let i = 0; i < rounds; i++) {
    const { count } = await prisma.job.updateMany({ where: { status: { in: ["PENDING", "FAILED"] } }, data: { runAt: new Date(0) } });
    if (count === 0) return;
    await drain();
  }
  throw new Error("queue did not settle");
}

async function inChunks<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

function payloadFor(phone: string, step: Step) {
  if (typeof step === "string") return [buildInboundTextPayload(phone, step)];
  if ("duplicate" in step) {
    const p = buildInboundTextPayload(phone, step.duplicate);
    return [p, p];
  }
  const title = TITLE.get(step.button) ?? step.button;
  return [step.template ? buildInboundTemplateButtonPayload(phone, step.button, title) : buildInboundButtonPayload(phone, step.button, title)];
}

export async function runWedding(guests: SimGuest[], log: (s: string) => void = () => {}) {
  // An established WhatsApp number (Meta tier above 250/day); budget deferral has its own test.
  await prisma.weddingSettings.upsert({
    where: { id: 1 },
    create: { id: 1, dailyMessageLimit: 2000, dailyReplyLimit: 5000, dailyAiCallLimit: 5000 },
    update: { dailyMessageLimit: 2000, dailyReplyLimit: 5000, dailyAiCallLimit: 5000 },
  });
  const rows = await prisma.guest.createManyAndReturn({
    data: guests.map((g) => ({
      fullName: g.fullName,
      phone: g.phone,
      group: g.group,
      maxGuests: g.maxGuests,
      ...(g.scenario.consent === false ? {} : { consentStatus: "GRANTED" as const, consentSource: "import", consentAt: new Date() }),
    })),
    select: { id: true, phone: true },
  });
  const ids = new Map(rows.map((r) => [r.phone, r.id]));
  log(`created ${guests.length} guests`);

  const toInvite = guests.filter((g) => g.scenario.invite !== false).map((g) => ids.get(g.phone)!);
  // Guests whose number is not on WhatsApp: the simulator reports "failed" like Meta would.
  await setSimulatedUndeliverable(guests.filter((g) => g.scenario.failDelivery).map((g) => g.phone));
  const report = await sendInvitations(toInvite);
  log(`invitations: ${JSON.stringify(report)}`);
  await drain(); // send them (simulated "delivered" statuses still pending)

  await flush(); // includes the simulated "delivered" / "failed" (131026) status webhooks

  const maxSteps = Math.max(...guests.map((g) => g.scenario.steps.length));
  for (let round = 0; round < maxSteps; round++) {
    let duplicates = 0;
    const active = guests.filter((g) => g.scenario.steps[round] !== undefined);
    // Different guests' webhooks arrive concurrently; one guest's copies stay in order (like Meta retries).
    await inChunks(active, 25, async (g) => {
      for (const p of payloadFor(g.phone, g.scenario.steps[round])) {
        const r = await processWebhookPayload(p); // (not `x += await …` – that loses updates across concurrent tasks)
        duplicates += r.duplicates;
      }
    });
    await flush();
    log(`round ${round + 1}/${maxSteps} done (duplicate webhooks ignored: ${duplicates})`);
  }
  await setSimulatedUndeliverable([]);
  return ids;
}
