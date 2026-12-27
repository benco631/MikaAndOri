import { MAX_ADULTS, MAX_CHILDREN, MAX_PARTY } from "../rsvp/questions";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "../db";
import { audit } from "../audit";
import { HttpError } from "../api";
import { normalizePhone } from "../phone";
import { initialState } from "../conversation/types";
import { queueOutbound, withinServiceWindow } from "../whatsapp/outbound";

/** Filter value for guests without a group. */
export const NO_GROUP = "__none__";

export const GuestFilterSchema = z.object({
  q: z.string().max(100).optional(),
  status: z.enum(["PENDING", "CONFIRMED", "DECLINED", "UNDECIDED", "AWAITING"]).optional(),
  invite: z.enum(["NOT_SENT", "QUEUED", "SENT", "DELIVERED", "READ", "FAILED"]).optional(),
  consent: z.enum(["UNKNOWN", "GRANTED", "OPTED_OUT"]).optional(),
  group: z.string().max(50).optional(),
  attention: z.enum(["1"]).optional(),
  /** Catering / transportation requirements of confirmed guests. */
  need: z.enum(["vegan", "vegetarian", "kids", "allergy", "transport", "any"]).optional(),
  sort: z.enum(["name", "updated", "status"]).optional(),
});
export type GuestFilter = z.infer<typeof GuestFilterSchema>;

export function guestWhere(f: GuestFilter): Prisma.GuestWhereInput {
  const where: Prisma.GuestWhereInput = {};
  if (f.q) {
    const digits = f.q.replace(/\D/g, "");
    where.OR = [
      { fullName: { contains: f.q, mode: "insensitive" } },
      { notes: { contains: f.q, mode: "insensitive" } },
      ...(digits.length >= 3 ? [{ phone: { contains: digits.replace(/^0/, "") } }] : []),
    ];
  }
  if (f.status === "AWAITING") {
    where.rsvpStatus = "PENDING";
    where.inviteStatus = { in: ["SENT", "DELIVERED", "READ"] };
  } else if (f.status) where.rsvpStatus = f.status;
  if (f.invite) where.inviteStatus = f.invite;
  if (f.consent) where.consentStatus = f.consent;
  if (f.group === NO_GROUP) where.AND = [{ OR: [{ group: null }, { group: "" }] }];
  else if (f.group) where.group = f.group;
  if (f.attention) where.needsAttention = true;
  if (f.need) {
    where.rsvpStatus = "CONFIRMED";
    if (f.need === "transport") where.needsTransport = true;
    else if (f.need === "any") where.AND = [...((where.AND as Prisma.GuestWhereInput[]) ?? []), { OR: [{ needsTransport: true }, { dietChoices: { hasSome: ["vegan", "vegetarian", "kids", "allergy"] } }] }];
    else where.dietChoices = { has: f.need };
  }
  return where;
}

export async function listGuests(f: GuestFilter) {
  const orderBy: Prisma.GuestOrderByWithRelationInput =
    f.sort === "updated" ? { updatedAt: "desc" } : f.sort === "status" ? { rsvpStatus: "asc" } : { fullName: "asc" };
  return prisma.guest.findMany({ where: guestWhere(f), orderBy, take: 2000 });
}

const count = z.number().int().min(0).max(99).nullable();

export const GuestCreateSchema = z.object({
  fullName: z.string().trim().min(1, "שם חובה").max(120),
  phone: z.string().trim().min(1, "טלפון חובה").max(30),
  group: z.string().trim().max(50).nullable().optional(),
  maxGuests: z.number().int().min(1).max(MAX_PARTY).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  consentGranted: z.boolean().optional(),
});

export async function createGuest(input: unknown) {
  const data = GuestCreateSchema.parse(input);
  const phone = normalizePhone(data.phone);
  if (!phone.ok) throw new HttpError(400, phone.error);
  const exists = await prisma.guest.findUnique({ where: { phone: phone.e164 }, select: { id: true } });
  if (exists) throw new HttpError(409, "אורח/ת עם מספר הטלפון הזה כבר קיים/ת");
  const g = await prisma.guest.create({
    data: {
      fullName: data.fullName,
      phone: phone.e164,
      group: data.group || null,
      maxGuests: data.maxGuests ?? null,
      notes: data.notes || null,
      ...(data.consentGranted ? { consentStatus: "GRANTED", consentSource: "admin", consentAt: new Date() } : {}),
    },
  });
  await audit("guest.created", { actor: "admin", entityType: "Guest", entityId: g.id });
  return g;
}

export const GuestUpdateSchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  group: z.string().trim().max(50).nullable().optional(),
  maxGuests: z.number().int().min(1).max(MAX_PARTY).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  consentStatus: z.enum(["UNKNOWN", "GRANTED", "OPTED_OUT"]).optional(),
  needsAttention: z.boolean().optional(),
  // Manual RSVP edit
  rsvpStatus: z.enum(["PENDING", "CONFIRMED", "DECLINED", "UNDECIDED"]).optional(),
  adults: count.optional(),
  children: count.optional(),
  dietary: z.string().max(300).nullable().optional(),
  guestMessage: z.string().max(1000).nullable().optional(),
});

export async function updateGuest(id: string, input: unknown) {
  const data = GuestUpdateSchema.parse(input);
  const g = await prisma.guest.findUnique({ where: { id } });
  if (!g) throw new HttpError(404, "אורח/ת לא נמצא/ה");

  const update: Prisma.GuestUpdateInput = {};
  if (data.fullName !== undefined) update.fullName = data.fullName;
  if (data.group !== undefined) update.group = data.group || null;
  if (data.maxGuests !== undefined) update.maxGuests = data.maxGuests;
  if (data.notes !== undefined) update.notes = data.notes || null;
  if (data.dietary !== undefined) update.dietary = data.dietary?.trim() || null;
  if (data.guestMessage !== undefined) update.guestMessage = data.guestMessage?.trim() || null;
  if (data.needsAttention !== undefined) {
    update.needsAttention = data.needsAttention;
    if (!data.needsAttention) update.attentionReason = null;
  }
  if (data.phone !== undefined && data.phone !== g.phone) {
    const p = normalizePhone(data.phone);
    if (!p.ok) throw new HttpError(400, p.error);
    const clash = await prisma.guest.findUnique({ where: { phone: p.e164 }, select: { id: true } });
    if (clash && clash.id !== id) throw new HttpError(409, "מספר הטלפון כבר שייך לאורח/ת אחר/ת");
    update.phone = p.e164;
  }
  if (data.consentStatus !== undefined && data.consentStatus !== g.consentStatus) {
    update.consentStatus = data.consentStatus;
    update.consentSource = "admin";
    update.consentAt = new Date();
    if (data.consentStatus === "OPTED_OUT") update.conversationState = initialState("opted_out");
    else if (g.consentStatus === "OPTED_OUT") update.conversationState = initialState(g.invitedAt ? "awaiting_rsvp" : "not_invited");
  }

  if (data.rsvpStatus !== undefined || data.adults !== undefined || data.children !== undefined) {
    const status = data.rsvpStatus ?? g.rsvpStatus;
    let adults = data.adults !== undefined ? data.adults : g.adults;
    let children = data.children !== undefined ? data.children : g.children;
    if (status === "CONFIRMED") {
      if (adults === null || adults < 1) throw new HttpError(400, "באישור הגעה נדרש לפחות מבוגר אחד");
      children = children ?? 0;
      if (adults > MAX_ADULTS || children > MAX_CHILDREN) throw new HttpError(400, `אפשר לאשר עד ${MAX_ADULTS} מבוגרים ו-${MAX_CHILDREN} ילדים`);
    } else if (status === "DECLINED") {
      adults = 0;
      children = 0;
    } else {
      adults = null;
      children = null;
    }
    const maxNote = status === "CONFIRMED" && g.maxGuests && adults! + children! > g.maxGuests;
    update.rsvpStatus = status;
    update.adults = adults;
    update.children = children;
    update.totalAttendees = adults === null || children === null ? null : adults + children;
    const stage = status === "CONFIRMED" ? "confirmed" : status === "DECLINED" ? "declined" : status === "UNDECIDED" ? "undecided" : g.invitedAt ? "awaiting_rsvp" : "not_invited";
    if (g.consentStatus !== "OPTED_OUT" && update.consentStatus !== "OPTED_OUT") update.conversationState = initialState(stage);
    update.rsvpSource = "admin";
    update.responses = { create: { phase: "FINAL", status, adults, children, source: "admin" } };
    await audit("guest.rsvp_manual_edit", {
      actor: "admin",
      entityType: "Guest",
      entityId: id,
      details: { from: g.rsvpStatus, to: status, adults, children, overMax: !!maxNote },
    });
  }

  const updated = await prisma.guest.update({ where: { id }, data: update });
  await audit("guest.updated", { actor: "admin", entityType: "Guest", entityId: id, details: { fields: Object.keys(update) } });
  return updated;
}

export async function deleteGuest(id: string) {
  const g = await prisma.guest.findUnique({ where: { id }, select: { id: true } });
  if (!g) throw new HttpError(404, "אורח/ת לא נמצא/ה");
  // Messages cascade. Queued jobs that referenced them become no-ops (their message no longer exists).
  await prisma.guest.delete({ where: { id } });
  await audit("guest.deleted", { actor: "admin", entityType: "Guest", entityId: id });
}

export async function setTakeover(id: string, on: boolean) {
  const g = await prisma.guest.update({ where: { id }, data: { humanTakeover: on, ...(on ? {} : { needsAttention: false, attentionReason: null }) } });
  if (!on) {
    // Hand back to the bot with a clean slate for unclear-message counting.
    const state = (g.conversationState as Record<string, unknown> | null) ?? null;
    if (state) await prisma.guest.update({ where: { id }, data: { conversationState: { ...state, unclearCount: 0, escalated: false } } });
  }
  await audit(on ? "guest.takeover_on" : "guest.takeover_off", { actor: "admin", entityType: "Guest", entityId: id });
  return g;
}

export const ManualMessageSchema = z.object({ text: z.string().trim().min(1).max(4000) });

export async function sendManualMessage(id: string, input: unknown) {
  const { text } = ManualMessageSchema.parse(input);
  const g = await prisma.guest.findUnique({ where: { id } });
  if (!g) throw new HttpError(404, "אורח/ת לא נמצא/ה");
  if (g.consentStatus === "OPTED_OUT") throw new HttpError(409, "האורח/ת ביקש/ה לא לקבל הודעות");
  if (!withinServiceWindow(g.lastInboundAt)) {
    throw new HttpError(409, "עברו יותר מ-24 שעות מההודעה האחרונה של האורח/ת – וואטסאפ מאפשר לשלוח רק תבנית מאושרת (למשל תזכורת)");
  }
  const res = await queueOutbound(prisma, {
    guestId: id,
    source: "ADMIN",
    payload: { type: "text", text },
    idempotencyKey: `admin:${id}:${Date.now()}`,
  });
  await audit("guest.manual_message", { actor: "admin", entityType: "Guest", entityId: id, details: { length: text.length } });
  return res;
}

/** Full personal-data export for one guest (data portability). */
export async function exportGuestData(id: string) {
  const g = await prisma.guest.findUnique({
    where: { id },
    include: { messages: { orderBy: { createdAt: "asc" } }, responses: { orderBy: { createdAt: "asc" } } },
  });
  if (!g) throw new HttpError(404, "אורח/ת לא נמצא/ה");
  await audit("guest.data_exported", { actor: "admin", entityType: "Guest", entityId: id });
  return g;
}

export async function exportAllData() {
  const [settings, guests] = await Promise.all([
    prisma.weddingSettings.findUnique({ where: { id: 1 } }),
    prisma.guest.findMany({ include: { messages: { orderBy: { createdAt: "asc" } }, responses: { orderBy: { createdAt: "asc" } } } }),
  ]);
  const unmatched = await prisma.message.findMany({ where: { guestId: null } });
  const campaigns = await prisma.campaign.findMany({ include: { recipients: true } });
  await audit("data.exported_all", { actor: "admin", details: { guests: guests.length } });
  return { exportedAt: new Date().toISOString(), settings, guests, campaigns, unmatchedMessages: unmatched };
}

export async function deleteAllGuestData() {
  const res = await prisma.$transaction([
    prisma.job.deleteMany({ where: { type: { in: ["send_message", "process_inbound", "sim_status"] } } }),
    prisma.message.deleteMany({}),
    prisma.guest.deleteMany({}),
    prisma.webhookEvent.deleteMany({}),
    prisma.campaign.deleteMany({}),
  ]);
  await audit("data.deleted_all", { actor: "admin", details: { guests: res[2].count, messages: res[1].count } });
  return { guests: res[2].count, messages: res[1].count };
}
