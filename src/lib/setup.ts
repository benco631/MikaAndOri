/**
 * WhatsApp Business setup wizard: configuration checklist, a read-only connection
 * check against the Graph API, and the safe test mode.
 *
 * Nothing here sends a WhatsApp message. The connection check performs only GET
 * requests (free, no messages), and only when the admin clicks the button.
 */
import { z } from "zod";
import { env, DEV_DEFAULTS, liveWhatsAppSendingEnabled } from "./env";
import { prisma } from "./db";
import { getSettings, type Settings } from "./settings";
import { normalizePhone } from "./phone";
import { readSystemState } from "./system-state";
import { tryConsume } from "./usage";
import { buildInvitationPayload } from "./invitations";
import { getWhatsAppProvider } from "./whatsapp/provider";
import { whatsappErrorHint } from "./whatsapp/errors";
import { WhatsAppSendError, renderPayloadText } from "./whatsapp/types";
import type { Guest } from "@/generated/prisma/client";

export type CheckState = "ok" | "warn" | "todo" | "info";
export type Check = { id: string; state: CheckState; title: string; detail: string };

export async function setupStatus() {
  const e = env();
  const settings = await getSettings();
  const [heartbeat, lastWebhook] = await Promise.all([
    readSystemState<{ at: string; mode: string }>("worker_heartbeat"),
    readSystemState<{ at: string }>("last_webhook"),
  ]);
  const cloud = e.WHATSAPP_MODE === "cloud";
  const webhookUrl = `${e.APP_BASE_URL.replace(/\/$/, "")}/api/webhooks/whatsapp`;
  const workerAgeMs = heartbeat ? Date.now() - new Date(heartbeat.value.at).getTime() : Infinity;

  const checks: Check[] = [
    {
      id: "wedding",
      state: settings.weddingDate && settings.venueName && (settings.brideName || settings.groomName) ? "ok" : "todo",
      title: "פרטי החתונה",
      detail: "שמות, תאריך ואולם מופיעים בהזמנה (עמוד הגדרות)",
    },
    {
      id: "worker",
      state: workerAgeMs < 3 * 60_000 ? "ok" : "todo",
      title: "תהליך הרקע (worker)",
      detail: heartbeat ? `פעילות אחרונה: ${new Date(heartbeat.value.at).toLocaleString("he-IL")}` : "לא זוהה worker פעיל – בלעדיו הודעות לא נשלחות ולא מעובדות",
    },
    {
      id: "phone_number_id",
      state: e.WHATSAPP_PHONE_NUMBER_ID ? "ok" : "todo",
      title: "מזהה מספר טלפון (Phone number ID)",
      detail: "WHATSAPP_PHONE_NUMBER_ID – מ-WhatsApp Manager › API Setup",
    },
    {
      id: "access_token",
      state: e.WHATSAPP_ACCESS_TOKEN ? "ok" : "todo",
      title: "טוקן גישה",
      detail: "WHATSAPP_ACCESS_TOKEN – מומלץ טוקן קבוע של System User (טוקן זמני פג אחרי 24 שעות)",
    },
    {
      id: "app_secret",
      state: e.WHATSAPP_APP_SECRET && e.WHATSAPP_APP_SECRET !== DEV_DEFAULTS.WHATSAPP_APP_SECRET ? "ok" : "todo",
      title: "App Secret לאימות webhooks",
      detail: "WHATSAPP_APP_SECRET – מ-App Settings › Basic. בלעדיו לא ניתן לאמת שהודעות באמת מגיעות מ-Meta",
    },
    {
      id: "verify_token",
      state: e.WHATSAPP_VERIFY_TOKEN.length >= 16 && e.WHATSAPP_VERIFY_TOKEN !== DEV_DEFAULTS.WHATSAPP_VERIFY_TOKEN ? "ok" : "todo",
      title: "Verify token",
      detail: "WHATSAPP_VERIFY_TOKEN – מחרוזת אקראית (16+ תווים) שמזינים גם ב-Meta בהגדרת ה-webhook",
    },
    {
      id: "https",
      state: e.APP_BASE_URL.startsWith("https://") ? "ok" : "todo",
      title: "כתובת ציבורית ב-HTTPS",
      detail: `APP_BASE_URL – Meta שולחת webhooks רק ל-HTTPS. כתובת ה-webhook: ${webhookUrl}`,
    },
    {
      id: "templates",
      state: settings.inviteTemplateName && settings.reminderTemplateName ? "info" : "todo",
      title: "תבניות הודעה מאושרות",
      detail: `"${settings.inviteTemplateName}" ו-"${settings.reminderTemplateName}" (${settings.templateLanguage}) – חייבות להיות מאושרות ב-WhatsApp Manager`,
    },
    {
      id: "webhook",
      state: lastWebhook ? "ok" : cloud ? "todo" : "info",
      title: "webhook התקבל מ-Meta",
      detail: lastWebhook ? `התקבל לאחרונה: ${new Date(lastWebhook.value.at).toLocaleString("he-IL")}` : "עדיין לא התקבל webhook חתום. שלחו הודעה מהטלפון למספר העסק כדי לבדוק",
    },
    {
      id: "mode",
      state: cloud ? "ok" : "info",
      title: "מצב חיבור",
      detail: cloud ? "WHATSAPP_MODE=cloud" : "מצב סימולציה (WHATSAPP_MODE=simulator) – אין חיבור לוואטסאפ",
    },
    {
      id: "approval",
      state: liveWhatsAppSendingEnabled() ? "ok" : "info",
      title: "אישור שליחה אמיתית",
      detail: liveWhatsAppSendingEnabled()
        ? "WHATSAPP_LIVE_SEND_APPROVED=yes – שליחה אמיתית מאופשרת"
        : 'שליחה אמיתית חסומה עד שמגדירים WHATSAPP_LIVE_SEND_APPROVED="yes" ומפעילים מחדש',
    },
  ];

  return {
    mode: e.WHATSAPP_MODE,
    live: liveWhatsAppSendingEnabled(),
    webhookUrl,
    apiVersion: e.WHATSAPP_API_VERSION,
    hasBusinessAccountId: !!e.WHATSAPP_BUSINESS_ACCOUNT_ID,
    testMode: { enabled: settings.testModeEnabled, recipients: settings.testRecipients },
    checks,
    stage: stageOf(checks, settings),
  };
}

/** 1 = configure, 2 = verify connection, 3 = test mode, 4 = live. */
function stageOf(checks: Check[], settings: Settings): 1 | 2 | 3 | 4 {
  const done = (id: string) => checks.find((c) => c.id === id)?.state === "ok";
  if (!["phone_number_id", "access_token", "app_secret", "verify_token", "https", "mode"].every(done)) return 1;
  if (!done("webhook")) return 2;
  return settings.testModeEnabled ? 3 : 4;
}

// ── Read-only connection check (GET only – no message is sent, nothing is billed) ──

export type ConnectionResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      phone: { display: string | null; verifiedName: string | null; quality: string | null; verification: string | null };
      templates: { name: string; status: string; category: string; language: string }[] | null;
    };

async function graphGet(path: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const e = env();
  const url = new URL(`https://graph.facebook.com/${e.WHATSAPP_API_VERSION}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { method: "GET", headers: { Authorization: `Bearer ${e.WHATSAPP_ACCESS_TOKEN}` }, signal: AbortSignal.timeout(15_000) });
  return { ok: res.ok, status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

export async function checkConnection(): Promise<ConnectionResult> {
  const e = env();
  if (e.WHATSAPP_MODE !== "cloud") return { ok: false, reason: "מצב סימולציה – אין חיבור לבדוק. הגדירו WHATSAPP_MODE=cloud" };
  if (!e.WHATSAPP_PHONE_NUMBER_ID || !e.WHATSAPP_ACCESS_TOKEN) return { ok: false, reason: "חסרים מזהה מספר או טוקן גישה" };
  try {
    const phone = await graphGet(e.WHATSAPP_PHONE_NUMBER_ID, {
      fields: "display_phone_number,verified_name,quality_rating,code_verification_status",
    });
    if (!phone.ok) {
      const code = (phone.json.error as { code?: number } | undefined)?.code;
      const reason =
        code === 190 || phone.status === 401
          ? "הטוקן לא תקף או פג תוקף"
          : code === 100
            ? "מזהה המספר לא נמצא או שאין לטוקן הרשאה אליו"
            : `Meta החזירה שגיאה (HTTP ${phone.status}${code ? `, קוד ${code}` : ""})`;
      return { ok: false, reason };
    }
    const j = phone.json as Record<string, string | undefined>;
    let templates: { name: string; status: string; category: string; language: string }[] | null = null;
    if (e.WHATSAPP_BUSINESS_ACCOUNT_ID) {
      const settings = await getSettings();
      const t = await graphGet(`${e.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates`, { fields: "name,status,category,language", limit: "200" });
      if (t.ok) {
        const wanted = new Set([settings.inviteTemplateName, settings.reminderTemplateName]);
        templates = ((t.json.data as { name: string; status: string; category: string; language: string }[]) ?? []).filter((x) => wanted.has(x.name));
      }
    }
    return {
      ok: true,
      phone: {
        display: j.display_phone_number ?? null,
        verifiedName: j.verified_name ?? null,
        quality: j.quality_rating ?? null,
        verification: j.code_verification_status ?? null,
      },
      templates,
    };
  } catch {
    return { ok: false, reason: "לא ניתן להתחבר ל-graph.facebook.com (רשת/זמן תגובה)" };
  }
}

// ── Safe test mode ──

export const DISABLE_TEST_MODE_PHRASE = "הפעלה מלאה";

export const TestModeInputSchema = z.object({
  enabled: z.boolean(),
  recipients: z.array(z.string().trim().min(1).max(40)).max(10),
  confirm: z.string().optional(),
});

export async function updateTestMode(input: z.infer<typeof TestModeInputSchema>) {
  const recipients: string[] = [];
  for (const raw of input.recipients) {
    const n = normalizePhone(raw);
    if (!n.ok) throw new TestModeError(`מספר לא תקין: ${raw}`);
    if (!recipients.includes(n.e164)) recipients.push(n.e164);
  }
  if (!input.enabled && input.confirm?.trim() !== DISABLE_TEST_MODE_PHRASE) {
    throw new TestModeError(`כדי לכבות את מצב הבדיקה ולאפשר שליחה לכל האורחים יש להקליד "${DISABLE_TEST_MODE_PHRASE}"`);
  }
  await prisma.weddingSettings.upsert({
    where: { id: 1 },
    create: { id: 1, testModeEnabled: input.enabled, testRecipients: recipients },
    update: { testModeEnabled: input.enabled, testRecipients: recipients },
  });
  return { enabled: input.enabled, recipients };
}

export class TestModeError extends Error {}

// ── Test message (only to an allow-listed test number) ──

export const TEST_MESSAGE_PHRASE = "שלח בדיקה";

/**
 * Sends the real invitation template (with sample data) to one allow-listed test number, so the
 * credentials, the template name/language and its parameters are verified end to end.
 * In cloud mode this requires WHATSAPP_LIVE_SEND_APPROVED=yes and the typed phrase.
 */
export async function sendTestMessage(rawPhone: string, confirm: string | undefined) {
  const e = env();
  const settings = await getSettings();
  const n = normalizePhone(rawPhone);
  if (!n.ok) throw new TestModeError("מספר לא תקין");
  if (!settings.testRecipients.includes(n.e164)) throw new TestModeError("אפשר לשלוח הודעת בדיקה רק למספר שמופיע ברשימת מספרי הבדיקה");
  if (e.WHATSAPP_MODE === "cloud") {
    if (!liveWhatsAppSendingEnabled()) throw new TestModeError('שליחה אמיתית לא אושרה (WHATSAPP_LIVE_SEND_APPROVED="yes")');
    if (confirm?.trim() !== TEST_MESSAGE_PHRASE) throw new TestModeError(`לאישור יש להקליד "${TEST_MESSAGE_PHRASE}"`);
  }
  if (!(await tryConsume("messages", settings.dailyMessageLimit))) throw new TestModeError("הגעתם למכסת ההודעות היומית");

  const payload = buildInvitationPayload({ fullName: "בדיקה" } as Guest, settings);
  try {
    const { waMessageId } = await getWhatsAppProvider().send(n.e164, payload);
    await prisma.message.create({
      data: { phone: n.e164, direction: "OUTBOUND", source: "ADMIN", kind: "template", body: `[בדיקה] ${renderPayloadText(payload)}`, status: "SENT", waMessageId },
    });
    return { ok: true as const, mode: e.WHATSAPP_MODE };
  } catch (err) {
    if (err instanceof WhatsAppSendError) return { ok: false as const, reason: whatsappErrorHint(err.code), code: String(err.code ?? "") };
    throw err;
  }
}
