/**
 * RSVP website (default guest flow): personal links, submissions, Save the Date separation,
 * campaigns, reminders, WhatsApp safety, privacy and backup/restore.
 * No test performs a network call – WhatsApp runs in simulator mode.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { findGuestByToken, regenerateLink, revokeLink } from "@/lib/rsvp/links";
import { submitRsvp, publicView, RsvpError } from "@/lib/rsvp/service";
import { getSettings } from "@/lib/settings";
import { computeStats } from "@/lib/stats";
import { sendCampaign, listCampaigns } from "@/lib/campaigns";
import { sendInvitations } from "@/lib/invitations";
import { scheduleReminders } from "@/lib/reminders";
import { drainQueue } from "@/lib/queue/handlers";
import { createBackup, decodeBackup, encodeBackup, restoreBackup, RestoreRefusedError } from "@/lib/backup";
import { POST as submitRoute } from "@/app/api/rsvp/[token]/route";
import { createGuest, flushAll, guestSays, outbound, resetDb } from "../helpers";

const DAY = 86_400_000;
let seq = 0;
const sid = () => `sub-${Date.now()}-${++seq}`;
const savedEnv = { ...process.env };

beforeEach(() => resetDb());
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
  resetEnvCache();
});

async function guestWithLink(data: Parameters<typeof createGuest>[0] = {}) {
  const g = await createGuest(data);
  expect(g.rsvpToken).toMatch(/^[0-9a-f]{64}$/);
  return g as typeof g & { rsvpToken: string };
}

async function errorCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    if (e instanceof RsvpError) return e.code;
    throw e;
  }
}

function setSettings(data: Parameters<typeof prisma.weddingSettings.update>[0]["data"]) {
  return prisma.weddingSettings.update({ where: { id: 1 }, data });
}

describe("personal links", () => {
  it("every guest gets a unique, unguessable token", async () => {
    const a = await guestWithLink({ phone: "+972501111111" });
    const b = await guestWithLink({ phone: "+972502222222" });
    expect(a.rsvpToken).not.toBe(b.rsvpToken);
    expect(a.rsvpToken).not.toContain(a.id);
    expect((await findGuestByToken(a.rsvpToken))?.id).toBe(a.id);
  });

  it("unknown, malformed, revoked and replaced links find nobody", async () => {
    const g = await guestWithLink();
    expect(await findGuestByToken("f".repeat(64))).toBeNull();
    expect(await findGuestByToken("nope")).toBeNull();
    const old = g.rsvpToken;
    const fresh = await regenerateLink(g.id);
    expect(fresh.rsvpToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await findGuestByToken(old)).toBeNull();
    expect((await findGuestByToken(fresh.rsvpToken!))?.id).toBe(g.id);
    await revokeLink(g.id);
    expect(await findGuestByToken(fresh.rsvpToken!)).toBeNull();
    expect(await errorCode(submitRsvp(fresh.rsvpToken!, { status: "CONFIRMED", adults: 1 }))).toBe("invalid_link");
    const actions = (await prisma.auditLog.findMany({ where: { entityId: g.id } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["rsvp_link.regenerated", "rsvp_link.revoked"]));
  });
});

describe("submitting an RSVP", () => {
  it("confirm, then update, then decline – the guest row holds the latest, history keeps all", async () => {
    const g = await guestWithLink({ maxGuests: 4 });
    const r1 = await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, children: 1, dietChoices: ["vegetarian"], vegetarianMeals: 2, needsTransport: true, transportPickup: "חיפה", message: "מזל טוב!", submissionId: sid() });
    expect(r1.duplicate).toBe(false);
    expect(r1.view.guest).toMatchObject({ status: "CONFIRMED", adults: 2, children: 1, dietChoices: ["vegetarian"], vegetarianMeals: 2, needsTransport: true, transportPickup: "חיפה" });
    let row = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(row).toMatchObject({ rsvpStatus: "CONFIRMED", adults: 2, children: 1, totalAttendees: 3, rsvpSource: "web", rsvpSubmissionCount: 1, dietChoices: ["vegetarian"], vegetarianMeals: 2, needsTransport: true, transportPickup: "חיפה", guestMessage: "מזל טוב!" });
    const first = row.rsvpFirstSubmittedAt;

    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 3, children: 1, submissionId: sid() });
    await submitRsvp(g.rsvpToken, { status: "DECLINED", adults: 3, children: 1, submissionId: sid() });
    row = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(row).toMatchObject({ rsvpStatus: "DECLINED", adults: 0, children: 0, totalAttendees: 0, rsvpSubmissionCount: 3, dietChoices: [], vegetarianMeals: null, needsTransport: null, transportPickup: null });
    expect(row.rsvpFirstSubmittedAt).toEqual(first);
    expect(row.rsvpLastSubmittedAt!.getTime()).toBeGreaterThanOrEqual(first!.getTime());
    const history = await prisma.rsvpResponse.findMany({ where: { guestId: g.id }, orderBy: { createdAt: "asc" } });
    expect(history.map((h) => h.status)).toEqual(["CONFIRMED", "CONFIRMED", "DECLINED"]);
    expect(history.every((h) => h.phase === "FINAL" && h.source === "web")).toBe(true);
  });

  it("undecided stores no numbers", async () => {
    const g = await guestWithLink();
    await submitRsvp(g.rsvpToken, { status: "UNDECIDED", adults: 2 });
    expect(await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ rsvpStatus: "UNDECIDED", adults: null, children: null, totalAttendees: null });
  });

  it("server enforces limits, adults-only and the minimum adult", async () => {
    const g = await guestWithLink({ maxGuests: 2 });
    expect(await errorCode(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, children: 1 }))).toBe("over_limit");
    expect(await errorCode(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 0, children: 1 }))).toBe("need_adult");
    expect(await errorCode(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1000 }))).toBe("invalid_input");
    await setSettings({ childrenInvited: false });
    expect(await errorCode(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1, children: 1 }))).toBe("adults_only");
    expect(await prisma.rsvpResponse.count()).toBe(0);
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).rsvpStatus).toBe("PENDING");
  });

  it("closed after the deadline, when disabled, and after the wedding", async () => {
    const g = await guestWithLink();
    await setSettings({ publicRsvpEnabled: false });
    expect(await errorCode(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1 }))).toBe("closed");
    await setSettings({ publicRsvpEnabled: true, rsvpDeadline: "2026-01-01" });
    expect(await errorCode(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1 }))).toBe("deadline");
    await setSettings({ rsvpDeadline: "", weddingDate: "2026-02-01" });
    expect(await errorCode(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1 }))).toBe("over");
    expect(await prisma.rsvpResponse.count()).toBe(0);
  });

  it("optional fields are ignored when the admin turned them off", async () => {
    await setSettings({ askDietary: false, askNotes: false });
    const g = await guestWithLink();
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1, dietChoices: ["vegan"], veganMeals: 1, message: "היי" });
    expect(await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ dietChoices: [], veganMeals: null, guestMessage: null });
  });

  it("a re-sent form (same submissionId) is stored once, even when the two requests race", async () => {
    const g = await guestWithLink();
    const id = sid();
    const results = await Promise.all(Array.from({ length: 5 }, () => submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, submissionId: id })));
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(await prisma.rsvpResponse.count({ where: { guestId: g.id } })).toBe(1);
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).rsvpSubmissionCount).toBe(1);
  });

  it("someone else's submissionId is refused", async () => {
    const a = await guestWithLink({ phone: "+972501111111" });
    const b = await guestWithLink({ phone: "+972502222222" });
    const id = sid();
    await submitRsvp(a.rsvpToken, { status: "CONFIRMED", adults: 1, submissionId: id });
    expect(await errorCode(submitRsvp(b.rsvpToken, { status: "CONFIRMED", adults: 1, submissionId: id }))).toBe("conflict");
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: b.id } })).rsvpStatus).toBe("PENDING");
  });

  it("concurrent submissions from several devices are applied one after the other", async () => {
    const g = await guestWithLink({ maxGuests: 10 });
    await Promise.all(Array.from({ length: 8 }, (_, i) => submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1 + (i % 3), children: 0, submissionId: sid() })));
    const row = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(row.rsvpSubmissionCount).toBe(8);
    expect(await prisma.rsvpResponse.count({ where: { guestId: g.id } })).toBe(8);
    const last = await prisma.rsvpResponse.findFirstOrThrow({ where: { guestId: g.id }, orderBy: { createdAt: "desc" } });
    expect(row.totalAttendees).toBe(row.adults! + row.children!);
    expect(row.adults).toBe(last.adults);
  });

  it("guests never affect each other", async () => {
    const a = await guestWithLink({ phone: "+972501111111" });
    const b = await guestWithLink({ phone: "+972502222222" });
    await submitRsvp(a.rsvpToken, { status: "CONFIRMED", adults: 2 });
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: b.id } })).rsvpStatus).toBe("PENDING");
  });
});

describe("Save the Date answers stay separate from final RSVPs", () => {
  it("stored in std* fields, never counted as confirmed, deadline does not apply", async () => {
    await setSettings({ rsvpPhase: "SAVE_THE_DATE", rsvpDeadline: "2026-01-01" });
    const g = await guestWithLink();
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, children: 1 });
    const h = await guestWithLink({ phone: "+972502222222" });
    await submitRsvp(h.rsvpToken, { status: "CONFIRMED", adults: null });
    const row = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(row).toMatchObject({ stdStatus: "CONFIRMED", stdAdults: 2, stdChildren: 1, rsvpStatus: "PENDING", adults: null, rsvpSubmissionCount: 0 });
    expect((await prisma.rsvpResponse.findFirstOrThrow({ where: { guestId: g.id } })).phase).toBe("SAVE_THE_DATE");

    const stats = await computeStats();
    expect(stats.confirmedContacts).toBe(0);
    expect(stats.confirmedAttendees).toBe(0);
    expect(stats.saveTheDate).toMatchObject({ likely: 2, likelyPeople: 3, noAnswer: 0 });

    // Switching to the final RSVP phase: the page asks again, the Save the Date answer is kept.
    await setSettings({ rsvpPhase: "RSVP", rsvpDeadline: "2027-06-01" });
    const view = publicView(row, await getSettings());
    expect(view.phase).toBe("RSVP");
    expect(view.guest.status).toBe("PENDING");
    await submitRsvp(g.rsvpToken, { status: "DECLINED" });
    expect(await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ stdStatus: "CONFIRMED", rsvpStatus: "DECLINED" });
  });
});

describe("statistics", () => {
  it("count website answers, opens, dietary requests and messages", async () => {
    const a = await guestWithLink({ phone: "+972501111111" });
    const b = await guestWithLink({ phone: "+972502222222" });
    await guestWithLink({ phone: "+972503333333" });
    await prisma.guest.update({ where: { id: a.id }, data: { linkFirstOpenedAt: new Date() } });
    await submitRsvp(a.rsvpToken, { status: "CONFIRMED", adults: 2, children: 2, dietChoices: ["allergy"], allergyDetails: "גלוטן", message: "מתרגשים" });
    await submitRsvp(b.rsvpToken, { status: "DECLINED" });
    await revokeLink(b.id);
    const s = await computeStats();
    expect(s).toMatchObject({ confirmedContacts: 1, confirmedAttendees: 4, confirmedAdults: 2, confirmedChildren: 2, declined: 1 });
    expect(s.website).toMatchObject({ withLink: 2, opened: 1, answeredOnline: 2, dietaryRequests: 1, guestMessages: 1 });
    expect(s.website.lastSubmissionAt).not.toBeNull();
  });
});

describe("privacy", () => {
  it("the public view and API response contain no phone, id, notes or token", async () => {
    const g = await guestWithLink({ notes: "סוד של המנהל", group: "משפחה" });
    const json = JSON.stringify(publicView(g, await getSettings()));
    for (const secret of [g.phone, g.phone.slice(4), g.id, "סוד של המנהל", g.rsvpToken]) expect(json).not.toContain(secret);

    const res = await submitRoute(req(g.rsvpToken, { status: "CONFIRMED", adults: 1 }), ctx(g.rsvpToken));
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const secret of [g.phone, g.id, "סוד של המנהל", g.rsvpToken]) expect(text).not.toContain(secret);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
});

function req(token: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000/api/rsvp/${token}`, {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });

describe("submission API", () => {
  it("rejects cross-origin, non-JSON, oversized, malformed and unknown requests", async () => {
    const g = await guestWithLink();
    const t = g.rsvpToken;
    const ok = { status: "CONFIRMED", adults: 1 };
    expect((await submitRoute(req(t, ok, { origin: "https://evil.example" }), ctx(t))).status).toBe(403);
    expect((await submitRoute(req(t, ok, { "content-type": "text/plain" }), ctx(t))).status).toBe(415);
    expect((await submitRoute(req(t, { ...ok, message: "x".repeat(9000) }), ctx(t))).status).toBe(413);
    expect((await submitRoute(req(t, "{not json"), ctx(t))).status).toBe(400);
    expect((await submitRoute(req("bad", ok), ctx("bad"))).status).toBe(404);
    expect((await submitRoute(req("f".repeat(64), ok), ctx("f".repeat(64)))).status).toBe(404);
    const over = await submitRoute(req(t, { status: "CONFIRMED", adults: 50 }), ctx(t));
    expect(over.status).toBe(400);
    expect((await over.json()).code).toBe("over_limit");
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).rsvpStatus).toBe("PENDING");
  });

  it("blocks link guessing after repeated misses from one address", async () => {
    let last = 0;
    for (let i = 0; i < 35; i++) {
      const t = (i.toString(16) + "f".repeat(64)).slice(0, 64);
      last = (await submitRoute(req(t, { status: "DECLINED" }, { "x-forwarded-for": "198.51.100.9" }), ctx(t))).status;
    }
    expect(last).toBe(429);
  });
});

describe("campaigns", () => {
  it("invitation carries the personal link; a second send is skipped", async () => {
    const g = await guestWithLink();
    const r = await sendCampaign("INVITATION", [g.id]);
    expect(r.queued).toBe(1);
    await flushAll();
    const [m] = await outbound(g.id);
    expect(["SENT", "DELIVERED", "READ"]).toContain(m.status);
    expect(m.campaignId).toBe(r.campaignId);
    const payload = m.payload as { urlButtons?: { text: string }[]; bodyParams: string[] };
    expect(payload.urlButtons?.[0].text).toBe(g.rsvpToken);
    expect(payload.bodyParams.at(-1)).toContain(`/rsvp/${g.rsvpToken}`);
    expect(["SENT", "DELIVERED", "READ"]).toContain((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).inviteStatus);

    const again = await sendCampaign("INVITATION", [g.id]);
    expect(again).toMatchObject({ queued: 0, alreadySent: 1, campaignId: null });
    expect(await prisma.campaign.count()).toBe(1);
  });

  it("skips guests without consent, opted out or without a link", async () => {
    const ok = await guestWithLink({ phone: "+972501111111" });
    const noConsent = await guestWithLink({ phone: "+972502222222", consentStatus: "UNKNOWN" });
    const opted = await guestWithLink({ phone: "+972503333333", consentStatus: "OPTED_OUT" });
    const noLink = await guestWithLink({ phone: "+972504444444" });
    await revokeLink(noLink.id);
    const r = await sendCampaign("SAVE_THE_DATE", [ok.id, noConsent.id, opted.id, noLink.id, "missing-id"]);
    expect(r).toMatchObject({ queued: 1, noConsent: 1, optedOut: 1, noLink: 1, notFound: 1 });
    const recipients = await prisma.campaignRecipient.findMany({ where: { campaignId: r.campaignId! } });
    expect(recipients.map((x) => x.outcome).sort()).toEqual(["queued", "skipped:no_consent", "skipped:no_link", "skipped:opted_out"]);
  });

  it("each kind is tracked separately and kept in history", async () => {
    const g = await guestWithLink();
    await sendCampaign("SAVE_THE_DATE", [g.id]);
    await sendCampaign("INVITATION", [g.id]);
    await sendCampaign("FINAL_CONFIRMATION", [g.id]);
    expect((await sendCampaign("SAVE_THE_DATE", [g.id])).alreadySent).toBe(1);
    expect((await sendCampaign("SAVE_THE_DATE", [g.id], { resend: true })).queued).toBe(1);
    await flushAll();
    const names = (await outbound(g.id)).map((m) => (m.payload as { name: string }).name);
    expect(names).toEqual(["wedding_save_the_date", "wedding_invitation", "wedding_final_confirmation", "wedding_save_the_date"]);
    const list = await listCampaigns();
    expect(list.map((c) => c.kind).sort()).toEqual(["FINAL_CONFIRMATION", "INVITATION", "SAVE_THE_DATE", "SAVE_THE_DATE"]);
    expect(list.every((c) => c.recipients === 1)).toBe(true);
  });

  it("two admins clicking send at the same moment queue one message", async () => {
    const g = await guestWithLink();
    const results = await Promise.all([sendCampaign("INVITATION", [g.id]), sendCampaign("INVITATION", [g.id]), sendCampaign("INVITATION", [g.id])]);
    expect(results.reduce((a, r) => a + r.queued, 0)).toBe(1);
    expect(await prisma.message.count({ where: { guestId: g.id } })).toBe(1);
  });

  it("manual reminder: once per 20 hours unless resent", async () => {
    const g = await guestWithLink();
    expect((await sendCampaign("REMINDER", [g.id])).queued).toBe(1);
    expect((await sendCampaign("REMINDER", [g.id])).alreadySent).toBe(1);
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).reminderCount).toBe(1);
  });

  it("refused when WhatsApp sending is disabled or the wedding is over", async () => {
    const g = await guestWithLink();
    process.env.WHATSAPP_SENDING = "disabled";
    resetEnvCache();
    await expect(sendCampaign("INVITATION", [g.id])).rejects.toMatchObject({ status: 409 });
    // The website keeps working while sending is off.
    expect((await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1 })).view.guest.status).toBe("CONFIRMED");
    process.env.WHATSAPP_SENDING = "enabled";
    resetEnvCache();
    await setSettings({ weddingDate: "2026-02-01", rsvpDeadline: "" });
    await expect(sendCampaign("INVITATION", [g.id])).rejects.toMatchObject({ status: 409 });
    expect(await prisma.message.count()).toBe(0);
  });
});

describe("WhatsApp safety in the worker", () => {
  it("messages already queued wait while sending is disabled, then go out", async () => {
    const g = await guestWithLink();
    await sendInvitations([g.id]);
    process.env.WHATSAPP_SENDING = "disabled";
    resetEnvCache();
    await drainQueue();
    expect((await outbound(g.id))[0].status).toBe("QUEUED");
    process.env.WHATSAPP_SENDING = "enabled";
    resetEnvCache();
    await flushAll();
    expect(["SENT", "DELIVERED", "READ"]).toContain((await outbound(g.id))[0].status);
  });

  it("stale messages are dropped instead of arriving out of context", async () => {
    const g = await guestWithLink();
    await sendCampaign("REMINDER", [g.id]);
    await prisma.message.updateMany({ data: { createdAt: new Date(Date.now() - 13 * 3_600_000) } });
    await flushAll();
    const [m] = await outbound(g.id);
    expect(m).toMatchObject({ status: "SKIPPED", error: "stale" });
  });

  it("nothing automated goes out after the wedding day", async () => {
    const g = await guestWithLink();
    await sendCampaign("FINAL_CONFIRMATION", [g.id]);
    await setSettings({ weddingDate: "2026-02-01", rsvpDeadline: "" });
    await flushAll();
    expect((await outbound(g.id))[0]).toMatchObject({ status: "SKIPPED", error: "wedding_over" });
  });
});

describe("automatic reminders (website flow)", () => {
  async function invitedGuest(phone: string, extra: Record<string, unknown> = {}) {
    const g = await guestWithLink({ phone, ...extra });
    await sendInvitations([g.id]);
    await flushAll();
    await prisma.guest.update({ where: { id: g.id }, data: { invitedAt: new Date(Date.now() - 4 * DAY) } });
    return g;
  }

  it("carry the personal link and skip guests whose link was revoked or who answered online", async () => {
    const a = await invitedGuest("+972501111111");
    const b = await invitedGuest("+972502222222");
    const c = await invitedGuest("+972503333333");
    await revokeLink(b.id);
    await submitRsvp(c.rsvpToken, { status: "CONFIRMED", adults: 1 });
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(1);
    await flushAll();
    const reminder = (await outbound(a.id)).find((m) => m.source === "REMINDER")!;
    expect((reminder.payload as { urlButtons: { text: string }[] }).urlButtons[0].text).toBe(a.rsvpToken);
  });

  it("can be switched off in settings or on the server", async () => {
    await invitedGuest("+972501111111");
    await setSettings({ remindersEnabled: false });
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(0);
    await setSettings({ remindersEnabled: true });
    process.env.REMINDERS = "disabled";
    resetEnvCache();
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(0);
    process.env.REMINDERS = "enabled";
    resetEnvCache();
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(1);
  });

  it("after months without running, old reminder rules are not sent", async () => {
    const g = await invitedGuest("+972501111111");
    await prisma.guest.update({ where: { id: g.id }, data: { invitedAt: new Date(Date.now() - 90 * DAY) } });
    await setSettings({ reminderSchedule: [{ kind: "after_invite", days: 3 }, { kind: "after_invite", days: 7 }] });
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(0);
  });
});

describe("guests writing on WhatsApp (website flow, no AI)", () => {
  it("an RSVP-like message gets the personal link once a day", async () => {
    const g = await guestWithLink();
    await guestSays(g.phone, "כן אנחנו מגיעים");
    await guestSays(g.phone, "2 אנשים");
    const replies = await outbound(g.id);
    expect(replies).toHaveLength(1);
    expect((replies[0].payload as { text: string }).text).toContain(`/rsvp/${g.rsvpToken}`);
    const row = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(row.rsvpStatus).toBe("PENDING"); // answers are given on the website only
  });

  it("questions are flagged for the couple, thanks get no reply, stop opts out", async () => {
    const g = await guestWithLink({ phone: "+972501111111" });
    await guestSays(g.phone, "תודה רבה!!");
    expect(await outbound(g.id)).toHaveLength(0);
    await guestSays(g.phone, "יש חניה במקום?");
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).needsAttention).toBe(true);

    const h = await guestWithLink({ phone: "+972502222222" });
    await guestSays(h.phone, "תסירו אותי מהרשימה");
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: h.id } })).consentStatus).toBe("OPTED_OUT");
    expect(await outbound(h.id)).toHaveLength(1);
    expect((await sendCampaign("INVITATION", [h.id], { resend: true })).optedOut).toBe(1);
  });
});

describe("backup and restore", () => {
  it("round-trips all data; refuses to overwrite unless asked; never resends queued messages", async () => {
    const g = await guestWithLink({ notes: "הערה" });
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, dietChoices: ["vegetarian"], vegetarianMeals: 2 });
    await sendCampaign("INVITATION", [g.id]); // stays QUEUED – not flushed
    const backup = decodeBackup(encodeBackup(await createBackup({ includeUploads: false })));
    expect(backup.counts).toMatchObject({ guests: 1, rsvpResponses: 1, campaigns: 1, messages: 1 });

    await expect(restoreBackup(backup)).rejects.toBeInstanceOf(RestoreRefusedError);

    await prisma.guest.update({ where: { id: g.id }, data: { fullName: "שונה" } });
    await restoreBackup(backup, { replace: true });
    const row = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(row).toMatchObject({ fullName: g.fullName, rsvpToken: g.rsvpToken, rsvpStatus: "CONFIRMED", dietChoices: ["vegetarian"], vegetarianMeals: 2, inviteStatus: "NOT_SENT" });
    expect(await prisma.rsvpResponse.count()).toBe(1);
    expect((await prisma.message.findFirstOrThrow()).status).toBe("SKIPPED");
    await flushAll();
    expect((await prisma.message.findFirstOrThrow()).status).toBe("SKIPPED");
    expect((await findGuestByToken(g.rsvpToken))?.id).toBe(g.id);
  });
});
