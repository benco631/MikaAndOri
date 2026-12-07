/**
 * Official Meta WhatsApp Cloud API provider.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages
 *
 * Safety: refuses to send unless WHATSAPP_MODE=cloud AND
 * WHATSAPP_LIVE_SEND_APPROVED=yes (see env.ts).
 */
import { env, liveWhatsAppSendingEnabled } from "../env";
import { toWhatsAppId } from "../phone";
import { RETRYABLE_CODES } from "./errors";
import { WhatsAppSendError, type OutboundPayload, type SendResult, type WhatsAppProvider } from "./types";


export function buildCloudRequestBody(toE164: string, p: OutboundPayload): Record<string, unknown> {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: toWhatsAppId(toE164) };
  switch (p.type) {
    case "text":
      return { ...base, type: "text", text: { preview_url: true, body: p.text.slice(0, 4096) } };
    case "buttons":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: p.text.slice(0, 1024) },
          action: {
            buttons: p.buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })),
          },
        },
      };
    case "image":
      return { ...base, type: "image", image: { link: p.url, ...(p.caption ? { caption: p.caption.slice(0, 1024) } : {}) } };
    case "template": {
      const components: Record<string, unknown>[] = [];
      if (p.headerImageUrl) {
        components.push({ type: "header", parameters: [{ type: "image", image: { link: p.headerImageUrl } }] });
      }
      if (p.bodyParams.length) {
        components.push({ type: "body", parameters: p.bodyParams.map((text) => ({ type: "text", text: sanitizeTemplateParam(text) })) });
      }
      (p.buttonPayloads ?? []).forEach((payload, index) => {
        components.push({ type: "button", sub_type: "quick_reply", index: String(index), parameters: [{ type: "payload", payload }] });
      });
      // Dynamic URL button: the parameter is only the suffix for the approved URL
      // (e.g. https://example.com/rsvp/{{1}}), percent-encoded as Meta requires.
      (p.urlButtons ?? []).forEach((b) => {
        components.push({ type: "button", sub_type: "url", index: String(b.index), parameters: [{ type: "text", text: encodeURIComponent(b.text) }] });
      });
      return { ...base, type: "template", template: { name: p.name, language: { code: p.language }, components } };
    }
  }
}

/** Template params may not contain newlines, tabs or 4+ consecutive spaces, and may not be empty. */
export function sanitizeTemplateParam(s: string): string {
  const v = s.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
  return v || "-";
}

export class CloudWhatsAppProvider implements WhatsAppProvider {
  readonly name = "cloud" as const;

  async send(toE164: string, payload: OutboundPayload): Promise<SendResult> {
    if (!liveWhatsAppSendingEnabled()) {
      throw new WhatsAppSendError("Live WhatsApp sending is not approved (WHATSAPP_LIVE_SEND_APPROVED != yes)", false, "not_approved");
    }
    const e = env();
    if (!e.WHATSAPP_PHONE_NUMBER_ID || !e.WHATSAPP_ACCESS_TOKEN) {
      throw new WhatsAppSendError("WhatsApp Cloud API credentials are missing", false, "config");
    }
    const url = `https://graph.facebook.com/${e.WHATSAPP_API_VERSION}/${e.WHATSAPP_PHONE_NUMBER_ID}/messages`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${e.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(buildCloudRequestBody(toE164, payload)),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      // A timeout is ambiguous (Meta may have accepted the message), so it is NOT retried –
      // the admin is asked to check instead. Failures to connect at all are safe to retry.
      if ((err as Error).name === "TimeoutError") throw new WhatsAppSendError("WhatsApp Cloud API timed out", false, "timeout");
      throw new WhatsAppSendError("Network error calling WhatsApp Cloud API", true, "network");
    }
    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id: string }[];
      error?: { code?: number; message?: string; error_subcode?: number };
    };
    if (res.ok && json.messages?.[0]?.id) return { waMessageId: json.messages[0].id };

    const code = json.error?.code;
    const retryable = res.status === 429 || res.status >= 500 || (code !== undefined && RETRYABLE_CODES.has(code));
    // Do not include the API message verbatim: it may echo the phone number.
    throw new WhatsAppSendError(`WhatsApp API error (HTTP ${res.status}, code ${code ?? "n/a"})`, retryable, code ?? res.status);
  }
}
