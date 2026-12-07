import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { sendInvitations } from "@/lib/invitations";
import { drainQueue } from "@/lib/queue/handlers";
import { BUTTONS } from "@/lib/conversation/types";
import { processWebhookPayload } from "@/lib/whatsapp/webhook";
import { buildInboundTextPayload, buildInboundTemplateButtonPayload, buildStatusPayload } from "@/lib/whatsapp/simulator";
import { setMessagingPaused } from "@/lib/settings";
import { createGuest, flushAll, guestPresses, guestSays, outbound, resetDb } from "../helpers";

const PHONE = "+972501234567";

// These tests exercise the legacy WhatsApp chatbot flow (optional, off by default).
beforeEach(() => resetDb({ flow: "chatbot" }));

describe("full RSVP conversation through webhook + worker", () => {
  it("invitation → template button → numbers → summary → confirm", async () => {
    const g = await createGuest();
    const report = await sendInvitations([g.id]);
    expect(report.queued).toBe(1);
    await flushAll();

    let guest = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(guest.inviteStatus).toBe("DELIVERED"); // simulator queued a delivered status webhook
    const [invite] = await outbound(g.id);
    expect(invite.kind).toBe("template");
    expect(invite.body).toContain("נועה ואיתי");

    // Quick-reply button on the template arrives as type "button"
    await processWebhookPayload(buildInboundTemplateButtonPayload(PHONE, BUTTONS.RSVP_YES, "מגיעים 🎉"));
    await drainQueue();
    await guestSays(PHONE, "אני ואשתי");
    await guestSays(PHONE, "בלי ילדים");

    guest = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(guest.rsvpStatus).toBe("PENDING"); // summary shown, not yet confirmed
    const msgs = await outbound(g.id);
    expect(msgs.at(-1)!.body).toContain("2 מבוגרים – סה״כ 2");
    expect(msgs.at(-1)!.kind).toBe("buttons");

    await guestPresses(PHONE, BUTTONS.CONFIRM_YES, "נכון, מאשרים ✅");
    guest = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(guest).toMatchObject({ rsvpStatus: "CONFIRMED", adults: 2, children: 0, totalAttendees: 2 });

    const sent = await outbound(g.id);
    expect(sent.every((m) => m.status !== "FAILED" && m.status !== "SKIPPED")).toBe(true);
    const audit = await prisma.auditLog.findMany({ where: { action: "conversation.rsvp.confirmed" } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].details)).not.toContain(PHONE);
  });

  it("change and cancellation after confirming", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    await guestSays(PHONE, "שלושה מבוגרים בלי ילדים");
    await guestSays(PHONE, "כן");
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).totalAttendees).toBe(3);

    await guestSays(PHONE, "תשנה אותנו משלושה לשניים");
    // still confirmed with old numbers while the change is pending
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).totalAttendees).toBe(3);
    await guestSays(PHONE, "2");
    await guestSays(PHONE, "נכון");
    expect(await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ rsvpStatus: "CONFIRMED", adults: 2, totalAttendees: 2 });

    await guestSays(PHONE, "בסוף לא נוכל להגיע");
    expect(await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ rsvpStatus: "DECLINED", totalAttendees: 0 });
  });

  it("duplicate webhooks are processed once", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    const payload = buildInboundTextPayload(PHONE, "מגיע לבד", "x", "wamid.DUPLICATE-1");
    const first = await processWebhookPayload(payload);
    const second = await processWebhookPayload(payload);
    expect(first.inbound).toBe(1);
    expect(second.duplicates).toBe(1);
    await drainQueue();
    const inbound = await prisma.message.count({ where: { guestId: g.id, direction: "INBOUND" } });
    expect(inbound).toBe(1);
    const autoReplies = await prisma.message.count({ where: { guestId: g.id, source: "AUTO" } });
    expect(autoReplies).toBe(1);
  });

  it("unknown sender is stored but never answered", async () => {
    await createGuest();
    await guestSays("+972529999999", "היי מי זה?");
    const unknown = await prisma.message.findFirstOrThrow({ where: { guestId: null } });
    expect(unknown.phone).toBe("+972529999999");
    expect(await prisma.message.count({ where: { direction: "OUTBOUND" } })).toBe(0);
  });

  it("opt-out: acknowledgement once, then silence and no reminders", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    await guestSays(PHONE, "תסירו אותי מהרשימה");
    const guest = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(guest.consentStatus).toBe("OPTED_OUT");
    const ack = (await outbound(g.id)).at(-1)!;
    expect(ack.body).toContain("הוסרתם");
    expect(ack.status).toBe("DELIVERED");

    const before = await prisma.message.count({ where: { direction: "OUTBOUND" } });
    await guestSays(PHONE, "מגיע לבד");
    expect(await prisma.message.count({ where: { direction: "OUTBOUND" } })).toBe(before);
    const again = await sendInvitations([g.id], { resend: true });
    expect(again.optedOut).toBe(1);
  });

  it("human takeover: guest messages are stored, no automatic replies", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    await prisma.guest.update({ where: { id: g.id }, data: { humanTakeover: true } });
    await guestSays(PHONE, "מגיע לבד");
    expect(await prisma.message.count({ where: { guestId: g.id, source: "AUTO" } })).toBe(0);
    const guest = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(guest.needsAttention).toBe(true);
    expect(guest.lastResponseText).toBe("מגיע לבד");
  });

  it("pause defers all automated messaging until resumed", async () => {
    const g = await createGuest();
    await setMessagingPaused(true);
    await sendInvitations([g.id]);
    await drainQueue();
    expect((await outbound(g.id))[0].status).toBe("QUEUED");
    const job = await prisma.job.findFirstOrThrow({ where: { type: "send_message" } });
    expect(job.status).toBe("PENDING");
    expect(job.attempts).toBe(0);

    await setMessagingPaused(false);
    await flushAll();
    expect((await outbound(g.id))[0].status).toBe("DELIVERED");
  });

  it("a failed delivery status marks the invitation failed and flags the guest", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]);
    await drainQueue(); // sends; the delivered status is still in the future
    const invite = (await outbound(g.id))[0];
    await processWebhookPayload(buildStatusPayload(invite.waMessageId!, PHONE, "failed"));
    const guest = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(guest.inviteStatus).toBe("FAILED");
    expect(guest.needsAttention).toBe(true);
    // A late "delivered" for an already-failed message is applied (Meta can retry delivery), but "read" never downgrades
    await processWebhookPayload(buildStatusPayload(invite.waMessageId!, PHONE, "read"));
    await processWebhookPayload(buildStatusPayload(invite.waMessageId!, PHONE, "delivered"));
    expect((await prisma.message.findUniqueOrThrow({ where: { id: invite.id } })).status).toBe("READ");
  });

  it("unexpected message types get a clarification, not a crash", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    const payload = buildInboundTextPayload(PHONE, "x");
    const value = payload.entry[0].changes[0].value as unknown as { messages: Record<string, unknown>[] };
    const m = value.messages[0];
    m.type = "sticker";
    delete m.text;
    await processWebhookPayload(payload);
    await drainQueue();
    const last = (await outbound(g.id)).at(-1)!;
    expect(last.body).toContain("לא הבנתי");
  });
});

describe("messaging policies", () => {
  it("invitations require consent and are never duplicated", async () => {
    const noConsent = await createGuest({ phone: "+972501111111", consentStatus: "UNKNOWN" });
    const ok = await createGuest({ phone: "+972502222222" });
    const r1 = await sendInvitations([noConsent.id, ok.id]);
    expect(r1).toMatchObject({ queued: 1, noConsent: 1 });
    const r2 = await sendInvitations([ok.id]);
    expect(r2).toMatchObject({ queued: 0, alreadyInvited: 1 });
    await flushAll();
    expect(await prisma.message.count({ where: { source: "INVITATION" } })).toBe(1);
  });

  it("free-form replies outside the 24h window are skipped", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    await guestSays(PHONE, "מגיע לבד");
    // simulate: the guest's last message was 25 hours ago, and a queued reply is now due
    await prisma.guest.update({ where: { id: g.id }, data: { lastInboundAt: new Date(Date.now() - 25 * 3600_000) } });
    const { queueOutbound } = await import("@/lib/whatsapp/outbound");
    await queueOutbound(prisma, { guestId: g.id, source: "ADMIN", payload: { type: "text", text: "שלום" }, idempotencyKey: "manual-1" });
    await drainQueue();
    const msg = await prisma.message.findUniqueOrThrow({ where: { idempotencyKey: "manual-1" } });
    expect(msg.status).toBe("SKIPPED");
    expect(msg.error).toBe("outside_24h_window");
  });

  it("daily message budget defers sending", async () => {
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { dailyMessageLimit: 1 } });
    const a = await createGuest({ phone: "+972501111111" });
    const b = await createGuest({ phone: "+972502222222" });
    await sendInvitations([a.id, b.id]);
    await drainQueue();
    const statuses = (await prisma.message.findMany({ where: { source: "INVITATION" } })).map((m) => m.status);
    expect(statuses.filter((s) => s === "QUEUED")).toHaveLength(1);
    expect(await prisma.job.count({ where: { type: "send_message", status: "PENDING", lastError: "daily_message_limit_reached" } })).toBe(1);
  });

  it("auto-reply cap stops loops and flags the guest", async () => {
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { maxAutoRepliesPerDay: 2 } });
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    for (const t of ["מה", "מה", "מה", "מה"]) await guestSays(PHONE, t);
    expect(await prisma.message.count({ where: { guestId: g.id, source: "AUTO" } })).toBe(2);
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).needsAttention).toBe(true);
  });
});
