/**
 * Production-readiness: crashes/restarts, provider failures, budgets and the
 * guarantees that keep real WhatsApp messages from being sent by accident.
 * No test here performs a network call: global fetch is stubbed and asserted on.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { prisma } from "@/lib/db";
import { resetEnvCache, configProblems, env } from "@/lib/env";
import { sendInvitations } from "@/lib/invitations";
import { drainQueue, runOnce } from "@/lib/queue/handlers";
import { claimJobs, recoverStaleJobs } from "@/lib/queue/queue";
import { clientIp } from "@/lib/rate-limit";
import { getWhatsAppProvider, setWhatsAppProviderForTests } from "@/lib/whatsapp/provider";
import { CloudWhatsAppProvider } from "@/lib/whatsapp/cloud";
import { WhatsAppSendError, type OutboundPayload, type WhatsAppProvider } from "@/lib/whatsapp/types";
import { queueOutbound } from "@/lib/whatsapp/outbound";
import { createGuest, flushAll, guestSays, outbound, resetDb } from "../helpers";

const PHONE = "+972501234567";

/** A provider stub that records calls and can be scripted to fail. */
function scriptedProvider(script: Array<"ok" | "retryable" | "permanent" | "crash">) {
  const calls: string[] = [];
  let i = 0;
  const p: WhatsAppProvider = {
    name: "cloud",
    async send(to: string, _payload: OutboundPayload) {
      calls.push(to);
      const step = script[Math.min(i++, script.length - 1)];
      if (step === "retryable") throw new WhatsAppSendError("throttled", true, 130429);
      if (step === "permanent") throw new WhatsAppSendError("undeliverable", false, 131026);
      if (step === "crash") throw new Error("process killed mid-request");
      return { waMessageId: `wamid.TEST.${calls.length}` };
    },
  };
  return { p, calls };
}

const savedEnv = { ...process.env };
function setEnv(vars: Record<string, string>) {
  Object.assign(process.env, vars);
  resetEnvCache();
}

beforeEach(async () => {
  await resetDb();
});
afterEach(() => {
  setWhatsAppProviderForTests(null);
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
  resetEnvCache();
  vi.unstubAllGlobals();
});

describe("worker crashes and restarts", () => {
  it("a job orphaned by a crashed worker is recovered and completed exactly once", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]);
    // Worker A claims the job and dies before finishing.
    const [claimed] = await claimJobs(prisma, "worker-A", 1);
    expect(claimed.type).toBe("send_message");
    await prisma.job.update({ where: { id: claimed.id }, data: { lockedAt: new Date(Date.now() - 15 * 60_000) } });
    // Worker B starts, recovers stale jobs and runs it.
    expect(await recoverStaleJobs(prisma)).toBe(1);
    await prisma.job.updateMany({ data: { runAt: new Date(0) } });
    await runOnce("worker-B");
    const msgs = await outbound(g.id);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].status).toBe("SENT");
    expect(await prisma.job.count({ where: { status: "RUNNING" } })).toBe(0);
  });

  it("a crash during the provider call never causes a blind resend (at-most-once)", async () => {
    const { p, calls } = scriptedProvider(["crash", "ok"]);
    setWhatsAppProviderForTests(p);
    const g = await createGuest();
    await sendInvitations([g.id]);
    await drainQueue(); // provider throws an unknown error → message stays SENDING
    expect((await outbound(g.id))[0].status).toBe("SENDING");
    await flushAll(); // the retry sees SENDING and does not call the provider again
    expect(calls).toHaveLength(1);
    const msg = (await outbound(g.id))[0];
    expect(msg.status).toBe("FAILED");
    expect(msg.error).toBe("send_interrupted");
    const guest = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(guest.needsAttention).toBe(true);
    expect(guest.attentionReason).toMatch(/לא ידוע אם ההודעה הגיעה/);
  });

  it("restarting the reminder scheduler twice does not duplicate reminders", async () => {
    const { scheduleReminders } = await import("@/lib/reminders");
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    await prisma.guest.update({ where: { id: g.id }, data: { invitedAt: new Date(Date.now() - 4 * 86_400_000) } });
    const [a, b] = await Promise.all([
      scheduleReminders(new Date(), { ignoreQuietHours: true }),
      scheduleReminders(new Date(), { ignoreQuietHours: true }),
    ]);
    expect(a + b).toBe(1);
    expect(await prisma.message.count({ where: { source: "REMINDER" } })).toBe(1);
  });
});

describe("failed message deliveries", () => {
  it("throttling errors are retried with backoff, then succeed", async () => {
    const { p, calls } = scriptedProvider(["retryable", "retryable", "ok"]);
    setWhatsAppProviderForTests(p);
    const g = await createGuest();
    await sendInvitations([g.id]);
    await drainQueue();
    const job = await prisma.job.findFirstOrThrow({ where: { type: "send_message" } });
    expect(job.status).toBe("FAILED"); // scheduled for retry
    expect(job.runAt.getTime()).toBeGreaterThan(Date.now()); // with backoff
    expect((await outbound(g.id))[0].status).toBe("QUEUED");
    await flushAll();
    expect(calls).toHaveLength(3);
    expect((await outbound(g.id))[0].status).toBe("SENT");
    // budget was refunded for the two rejected attempts
    expect((await prisma.usageCounter.findFirstOrThrow({ where: { key: { endsWith: ":messages" } } })).count).toBe(1);
  });

  it("permanent errors fail immediately with a Hebrew explanation for the admin", async () => {
    const { p, calls } = scriptedProvider(["permanent"]);
    setWhatsAppProviderForTests(p);
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    expect(calls).toHaveLength(1);
    const guest = await prisma.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(guest.inviteStatus).toBe("FAILED");
    expect(guest.attentionReason).toContain("לא ניתן למסור");
    expect(await prisma.job.count({ where: { status: "DEAD" } })).toBe(1);
  });

  it("retries stop after maxAttempts", async () => {
    const { p, calls } = scriptedProvider(["retryable"]);
    setWhatsAppProviderForTests(p);
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll(20);
    expect(calls).toHaveLength(5);
    expect((await outbound(g.id))[0].status).toBe("FAILED");
    expect(await prisma.job.count({ where: { status: "DEAD" } })).toBe(1);
  });
});

describe("budgets", () => {
  it("invitations and in-conversation replies have separate daily budgets", async () => {
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { dailyMessageLimit: 1 } });
    const a = await createGuest();
    const b = await createGuest({ phone: "+972502222222" });
    await sendInvitations([a.id]);
    await flushAll();
    await sendInvitations([b.id]); // over the invitation budget → deferred
    await flushAll();
    expect((await outbound(b.id))[0].status).toBe("QUEUED");
    // …but guest A still gets answers in the middle of the conversation
    await guestSays(PHONE, "מגיע לבד");
    const replies = (await outbound(a.id)).filter((m) => m.source === "AUTO");
    expect(replies.length).toBeGreaterThan(0);
    expect(replies.every((m) => m.status === "SENT" || m.status === "DELIVERED")).toBe(true);
  });
});

describe("simulator mode can never send real WhatsApp messages", () => {
  it("makes no network request even with real-looking credentials and the approval flag set", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 500 }));
    vi.stubGlobal("fetch", fetchSpy);
    setEnv({
      WHATSAPP_MODE: "simulator",
      WHATSAPP_LIVE_SEND_APPROVED: "yes",
      WHATSAPP_PHONE_NUMBER_ID: "123456789",
      WHATSAPP_ACCESS_TOKEN: "EAAG-real-looking-token",
    });
    expect(getWhatsAppProvider().name).toBe("simulator");
    const g = await createGuest();
    await sendInvitations([g.id]);
    await flushAll();
    await guestSays(PHONE, "מגיע לבד");
    expect((await outbound(g.id)).length).toBeGreaterThan(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("the cloud provider refuses without the explicit approval flag (no request is made)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    setEnv({
      WHATSAPP_MODE: "cloud",
      WHATSAPP_LIVE_SEND_APPROVED: "",
      WHATSAPP_PHONE_NUMBER_ID: "123",
      WHATSAPP_ACCESS_TOKEN: "x",
      WHATSAPP_APP_SECRET: "a-real-app-secret-value",
      WHATSAPP_VERIFY_TOKEN: "a-random-verify-token-123",
    });
    await expect(new CloudWhatsAppProvider().send(PHONE, { type: "text", text: "hi" })).rejects.toMatchObject({ code: "not_approved" });
    setEnv({ WHATSAPP_LIVE_SEND_APPROVED: "true" }); // anything but exactly "yes"
    await expect(new CloudWhatsAppProvider().send(PHONE, { type: "text", text: "hi" })).rejects.toMatchObject({ code: "not_approved" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("messages queued in simulator mode are never sent after switching to cloud mode", async () => {
    const g = await createGuest();
    await sendInvitations([g.id]); // queued while in simulator mode (worker not run yet)
    const { p, calls } = scriptedProvider(["ok"]);
    setWhatsAppProviderForTests(p);
    setEnv({ WHATSAPP_MODE: "cloud", WHATSAPP_APP_SECRET: "a-real-app-secret-value", WHATSAPP_VERIFY_TOKEN: "a-random-verify-token-123" });
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { testModeEnabled: false } });
    await flushAll();
    expect(calls).toHaveLength(0);
    const msg = (await outbound(g.id))[0];
    expect(msg.status).toBe("SKIPPED");
    expect(msg.error).toBe("created_in_simulator");
  });

  it("safe test mode (on by default) only messages allow-listed numbers in cloud mode", async () => {
    const { p, calls } = scriptedProvider(["ok"]);
    setWhatsAppProviderForTests(p);
    setEnv({ WHATSAPP_MODE: "cloud", WHATSAPP_APP_SECRET: "a-real-app-secret-value", WHATSAPP_VERIFY_TOKEN: "a-random-verify-token-123" });
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { testRecipients: ["+972509999999"] } });
    const guest = await createGuest();
    const tester = await createGuest({ phone: "+972509999999", fullName: "בודק" });
    await sendInvitations([guest.id, tester.id]);
    await flushAll();
    expect(calls).toEqual(["+972509999999"]);
    expect((await outbound(guest.id))[0].error).toBe("test_mode");
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: guest.id } })).inviteStatus).toBe("NOT_SENT");
  });
});

describe("configuration safety", () => {
  const base = env();
  it("rejects development defaults in production", () => {
    const problems = configProblems({
      ...base,
      NODE_ENV: "production",
      SESSION_SECRET: "dev-only-session-secret-change-me-0123456789abcdef",
      ADMIN_PASSWORD_HASH: "",
    });
    expect(problems.join()).toMatch(/SESSION_SECRET/);
    expect(problems.join()).toMatch(/ADMIN_PASSWORD_HASH/);
  });

  it("rejects placeholder webhook secrets in cloud mode", () => {
    const problems = configProblems({ ...base, WHATSAPP_MODE: "cloud", WHATSAPP_APP_SECRET: "dev-simulator-app-secret", WHATSAPP_VERIFY_TOKEN: "short" });
    expect(problems).toHaveLength(2);
  });

  it("rate limiting cannot be bypassed by spoofing X-Forwarded-For", () => {
    const spoofed = new Headers({ "x-forwarded-for": "1.2.3.4" });
    const other = new Headers({ "x-forwarded-for": "5.6.7.8" });
    expect(clientIp(spoofed)).toBe(clientIp(other)); // untrusted header ignored
    setEnv({ TRUST_PROXY: "yes" });
    // behind a trusted proxy, the proxy-appended (right-most) address is used
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }))).toBe("203.0.113.9");
  });
});

describe("free-form messages", () => {
  it("are skipped outside the 24h window even when queued earlier", async () => {
    const g = await createGuest({ lastInboundAt: new Date(Date.now() - 25 * 3600_000) });
    await queueOutbound(prisma, { guestId: g.id, source: "ADMIN", payload: { type: "text", text: "שלום" }, idempotencyKey: "m1" });
    await flushAll();
    expect((await outbound(g.id))[0].error).toBe("outside_24h_window");
  });
});

describe("concurrency", () => {
  it("a double-clicked 'send invitations' sends exactly one invitation", async () => {
    const g = await createGuest();
    const reports = await Promise.all([sendInvitations([g.id]), sendInvitations([g.id]), sendInvitations([g.id])]);
    expect(reports.reduce((a, r) => a + r.queued, 0)).toBe(1);
    expect(reports.reduce((a, r) => a + r.alreadyInvited, 0)).toBe(2);
    await flushAll();
    expect(await prisma.message.count({ where: { source: "INVITATION" } })).toBe(1);
  });
});

describe("login rate limiting", () => {
  it("only failed attempts count: the admin is never locked out by successful logins", async () => {
    const { POST } = await import("@/app/api/auth/login/route");
    const { NextRequest } = await import("next/server");
    const attempt = (password: string) =>
      POST(new NextRequest("http://localhost/api/auth/login", { method: "POST", body: JSON.stringify({ password }) }));
    for (let i = 0; i < 15; i++) expect((await attempt("test-admin-password")).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await attempt("wrong")).status).toBe(401);
    expect((await attempt("wrong")).status).toBe(429);
    expect((await attempt("test-admin-password")).status).toBe(429); // no guessing while locked
  });
});
