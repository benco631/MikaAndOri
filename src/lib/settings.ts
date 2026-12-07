import { z } from "zod";
import { prisma, type Db } from "./db";
import type { WeddingSettings } from "@/generated/prisma/client";

export const ReminderRuleSchema = z.object({
  kind: z.enum(["after_invite", "before_deadline"]),
  days: z.number().int().min(0).max(120),
});
export const ReminderScheduleSchema = z.array(ReminderRuleSchema).max(10);
export type ReminderRule = z.infer<typeof ReminderRuleSchema>;

const dateStr = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "תאריך בפורמט YYYY-MM-DD")]);
const timeStr = z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}$/, "שעה בפורמט HH:MM")]);
const urlStr = z.union([
  z.literal(""),
  z.string().max(2000).refine((v) => /^https?:\/\//i.test(v) || v.startsWith("/"), "קישור לא תקין"),
]);

export const SettingsInputSchema = z.object({
  brideName: z.string().trim().max(100),
  groomName: z.string().trim().max(100),
  weddingDate: dateStr,
  weddingTime: timeStr,
  venueName: z.string().trim().max(200),
  venueAddress: z.string().trim().max(300),
  mapsLink: urlStr,
  invitationImageUrl: urlStr,
  rsvpDeadline: dateStr,
  customInviteMessage: z.string().max(1000),
  childrenInvited: z.boolean(),
  reminderSchedule: ReminderScheduleSchema,
  messagingPaused: z.boolean(),
  inviteTemplateName: z.string().trim().min(1).max(512).regex(/^[a-z0-9_]+$/, "שם תבנית: אותיות קטנות באנגלית, ספרות וקו תחתון"),
  reminderTemplateName: z.string().trim().min(1).max(512).regex(/^[a-z0-9_]+$/, "שם תבנית: אותיות קטנות באנגלית, ספרות וקו תחתון"),
  templateLanguage: z.string().trim().min(2).max(10),
  dailyMessageLimit: z.number().int().min(0).max(100000),
  dailyReplyLimit: z.number().int().min(0).max(100000),
  dailyAiCallLimit: z.number().int().min(0).max(100000),
  maxAutoRepliesPerDay: z.number().int().min(1).max(200),
});
export type SettingsInput = z.infer<typeof SettingsInputSchema>;

export type Settings = Omit<WeddingSettings, "reminderSchedule"> & { reminderSchedule: ReminderRule[] };

function hydrate(row: WeddingSettings): Settings {
  const parsed = ReminderScheduleSchema.safeParse(row.reminderSchedule);
  return { ...row, reminderSchedule: parsed.success ? parsed.data : [] };
}

export async function getSettings(db: Db = prisma): Promise<Settings> {
  const row = await db.weddingSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  return hydrate(row);
}

export async function updateSettings(input: SettingsInput, db: Db = prisma): Promise<Settings> {
  const data = SettingsInputSchema.parse(input);
  const row = await db.weddingSettings.upsert({
    where: { id: 1 },
    create: { id: 1, ...data },
    update: data,
  });
  return hydrate(row);
}

export async function setMessagingPaused(paused: boolean, db: Db = prisma) {
  await db.weddingSettings.upsert({ where: { id: 1 }, create: { id: 1, messagingPaused: paused }, update: { messagingPaused: paused } });
}

const HE_DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

/** "יום חמישי, 12.6.2027" */
export function formatHebrewDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `יום ${HE_DAYS[d.getUTCDay()]}, ${+m[3]}.${+m[2]}.${m[1]}`;
}

export function coupleNames(s: Pick<Settings, "brideName" | "groomName">): string {
  if (s.brideName && s.groomName) return `${s.brideName} ו${s.groomName}`;
  return s.brideName || s.groomName || "הזוג המאושר";
}
