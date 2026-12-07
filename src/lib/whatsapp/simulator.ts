/**
 * Local WhatsApp simulator. Nothing leaves the machine.
 *
 * Outbound messages are "accepted" with a fake wamid, and a simulated
 * delivery-status webhook is queued so the full status pipeline runs.
 * Inbound guest messages are produced by the simulator UI, which builds
 * Meta-shaped webhook payloads and feeds them through the real webhook handler.
 */
import { randomUUID, createHmac } from "node:crypto";
import { prisma } from "../db";
import { enqueueJob } from "../queue/queue";
import { toWhatsAppId } from "../phone";
import { readSystemState, recordSystemState } from "../system-state";
import type { OutboundPayload, SendResult, WhatsAppProvider } from "./types";

/**
 * Numbers the simulator treats as "not on WhatsApp" (Meta reports failed / 131026).
 * Stored in the database so the web app, the worker and scripts all agree.
 */
const UNDELIVERABLE_KEY = "simulator_undeliverable";
export async function setSimulatedUndeliverable(phones: string[]) {
  await recordSystemState(UNDELIVERABLE_KEY, phones);
}
async function isSimulatedUndeliverable(phone: string): Promise<boolean> {
  const s = await readSystemState<string[]>(UNDELIVERABLE_KEY);
  return Array.isArray(s?.value) && s.value.includes(phone);
}

export class SimulatorWhatsAppProvider implements WhatsAppProvider {
  readonly name = "simulator" as const;

  async send(toE164: string, _payload: OutboundPayload): Promise<SendResult> {
    const waMessageId = `wamid.SIM.${randomUUID()}`;
    const status = (await isSimulatedUndeliverable(toE164)) ? "failed" : "delivered";
    await enqueueJob(prisma, "sim_status", { waMessageId, status, toE164 }, { runAt: new Date(Date.now() + 800) });
    return { waMessageId };
  }
}

const SIM_PHONE_NUMBER_ID = "SIMULATED_PHONE_NUMBER_ID";

function envelope(value: Record<string, unknown>) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "SIMULATED_WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "972500000000", phone_number_id: SIM_PHONE_NUMBER_ID },
              ...value,
            },
          },
        ],
      },
    ],
  };
}

export function buildInboundTextPayload(fromE164: string, text: string, name = "Simulated Guest", waMessageId = `wamid.SIMIN.${randomUUID()}`) {
  const wa = toWhatsAppId(fromE164);
  return envelope({
    contacts: [{ profile: { name }, wa_id: wa }],
    messages: [{ from: wa, id: waMessageId, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
  });
}

export function buildInboundButtonPayload(fromE164: string, buttonId: string, title: string, waMessageId = `wamid.SIMIN.${randomUUID()}`) {
  const wa = toWhatsAppId(fromE164);
  return envelope({
    contacts: [{ profile: { name: "Simulated Guest" }, wa_id: wa }],
    messages: [
      {
        from: wa,
        id: waMessageId,
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: buttonId, title } },
      },
    ],
  });
}

/** Quick-reply button on a *template* message arrives as type "button". */
export function buildInboundTemplateButtonPayload(fromE164: string, payload: string, text: string, waMessageId = `wamid.SIMIN.${randomUUID()}`) {
  const wa = toWhatsAppId(fromE164);
  return envelope({
    contacts: [{ profile: { name: "Simulated Guest" }, wa_id: wa }],
    messages: [
      { from: wa, id: waMessageId, timestamp: String(Math.floor(Date.now() / 1000)), type: "button", button: { payload, text } },
    ],
  });
}

export function buildStatusPayload(waMessageId: string, toE164: string, status: "sent" | "delivered" | "read" | "failed") {
  return envelope({
    statuses: [
      {
        id: waMessageId,
        status,
        timestamp: String(Math.floor(Date.now() / 1000)),
        recipient_id: toWhatsAppId(toE164),
        ...(status === "failed"
          ? { errors: [{ code: 131026, title: "Message undeliverable (simulated)" }] }
          : {}),
      },
    ],
  });
}

export function signPayload(rawBody: string, secret: string): string {
  return "sha256=" + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}
