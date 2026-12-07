/** Setup wizard. Graph API calls are mocked; no test touches the network. */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { prisma } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { checkConnection, sendTestMessage, setupStatus, updateTestMode } from "@/lib/setup";
import { setWhatsAppProviderForTests } from "@/lib/whatsapp/provider";
import { resetDb } from "../helpers";

const saved = { ...process.env };
const CLOUD = {
  WHATSAPP_MODE: "cloud",
  WHATSAPP_PHONE_NUMBER_ID: "1111",
  WHATSAPP_ACCESS_TOKEN: "token",
  WHATSAPP_APP_SECRET: "a-real-app-secret-value",
  WHATSAPP_VERIFY_TOKEN: "a-random-verify-token-123",
  WHATSAPP_BUSINESS_ACCOUNT_ID: "2222",
};
function setEnv(v: Record<string, string>) {
  Object.assign(process.env, v);
  resetEnvCache();
}

beforeEach(resetDb);
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  resetEnvCache();
  setWhatsAppProviderForTests(null);
  vi.unstubAllGlobals();
});

describe("setup status", () => {
  it("starts at step 1 with test mode on in a fresh install", async () => {
    const s = await setupStatus();
    expect(s.stage).toBe(1);
    expect(s.testMode.enabled).toBe(true);
    expect(s.checks.find((c) => c.id === "app_secret")?.state).toBe("ok"); // test secret is not the dev default
    expect(s.webhookUrl).toMatch(/\/api\/webhooks\/whatsapp$/);
  });
});

describe("connection check", () => {
  it("does nothing in simulator mode", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await checkConnection()).toMatchObject({ ok: false });
    expect(f).not.toHaveBeenCalled();
  });

  it("uses read-only GET requests and reports phone + template status", async () => {
    setEnv(CLOUD);
    const f = vi.fn(async (url: URL) =>
      url.pathname.endsWith("/message_templates")
        ? Response.json({ data: [{ name: "wedding_invitation", status: "APPROVED", category: "MARKETING", language: "he" }, { name: "other", status: "APPROVED", category: "UTILITY", language: "he" }] })
        : Response.json({ display_phone_number: "+972 50-000-0000", verified_name: "Test", quality_rating: "GREEN", code_verification_status: "VERIFIED" }),
    );
    vi.stubGlobal("fetch", f);
    const r = await checkConnection();
    expect(r).toMatchObject({ ok: true, phone: { quality: "GREEN" }, templates: [{ name: "wedding_invitation", category: "MARKETING" }] });
    expect(f).toHaveBeenCalledTimes(2);
    for (const call of f.mock.calls as unknown as [URL, RequestInit][]) {
      expect(call[1].method).toBe("GET");
      expect(String(call[0])).toMatch(/^https:\/\/graph\.facebook\.com\/v25\.0\//);
    }
  });

  it("explains an expired token in Hebrew", async () => {
    setEnv(CLOUD);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: 190 } }, { status: 401 })));
    expect(await checkConnection()).toEqual({ ok: false, reason: "הטוקן לא תקף או פג תוקף" });
  });
});

describe("safe test mode", () => {
  it("normalizes recipients and requires the typed phrase to turn off", async () => {
    expect(await updateTestMode({ enabled: true, recipients: ["050-123-4567", "+972501234567"] })).toEqual({ enabled: true, recipients: ["+972501234567"] });
    await expect(updateTestMode({ enabled: false, recipients: [] })).rejects.toThrow("הפעלה מלאה");
    await expect(updateTestMode({ enabled: false, recipients: [], confirm: "כן" })).rejects.toThrow();
    expect((await prisma.weddingSettings.findUniqueOrThrow({ where: { id: 1 } })).testModeEnabled).toBe(true);
    await updateTestMode({ enabled: false, recipients: [], confirm: "הפעלה מלאה" });
    expect((await prisma.weddingSettings.findUniqueOrThrow({ where: { id: 1 } })).testModeEnabled).toBe(false);
  });

  it("test messages go only to allow-listed numbers", async () => {
    await expect(sendTestMessage("0501234567", undefined)).rejects.toThrow("רשימת מספרי הבדיקה");
    await updateTestMode({ enabled: true, recipients: ["0501234567"] });
    expect(await sendTestMessage("0501234567", undefined)).toEqual({ ok: true, mode: "simulator" });
    const m = await prisma.message.findFirstOrThrow({ where: { phone: "+972501234567" } });
    expect(m.body).toMatch(/^\[בדיקה\]/);
  });

  it("in cloud mode a test message needs the approval flag and the typed phrase", async () => {
    setEnv(CLOUD);
    const send = vi.fn(async () => ({ waMessageId: "wamid.T" }));
    setWhatsAppProviderForTests({ name: "cloud", send });
    await updateTestMode({ enabled: true, recipients: ["0501234567"] });
    await expect(sendTestMessage("0501234567", "שלח בדיקה")).rejects.toThrow("WHATSAPP_LIVE_SEND_APPROVED");
    setEnv({ WHATSAPP_LIVE_SEND_APPROVED: "yes" });
    await expect(sendTestMessage("0501234567", "")).rejects.toThrow("שלח בדיקה");
    expect(send).not.toHaveBeenCalled();
    expect(await sendTestMessage("0501234567", "שלח בדיקה")).toEqual({ ok: true, mode: "cloud" });
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0] as unknown as [string, { type: string }])[1].type).toBe("template");
  });
});
