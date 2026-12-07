import type { ButtonId } from "../conversation/types";

/** What we store in Message.payload for outbound messages and hand to providers. */
export type OutboundPayload =
  | { type: "text"; text: string }
  | { type: "buttons"; text: string; buttons: { id: ButtonId | string; title: string }[] }
  | {
      type: "template";
      name: string;
      language: string;
      bodyParams: string[];
      headerImageUrl?: string;
      /** Payloads for the template's quick-reply buttons, in order. */
      buttonPayloads?: string[];
      /** Human-readable rendering (for the dashboard / simulator only). */
      rendered: string;
      renderedButtons?: string[];
    }
  | { type: "image"; url: string; caption?: string };

export type SendResult = { waMessageId: string };

export class WhatsAppSendError extends Error {
  constructor(
    message: string,
    public readonly retryable: boolean,
    public readonly code?: string | number,
  ) {
    super(message);
  }
}

export interface WhatsAppProvider {
  readonly name: "cloud" | "simulator";
  send(toE164: string, payload: OutboundPayload): Promise<SendResult>;
}

/** Plain-text rendering of any payload, for storage and display. */
export function renderPayloadText(p: OutboundPayload): string {
  switch (p.type) {
    case "text":
      return p.text;
    case "buttons":
      return p.text;
    case "template":
      return p.rendered;
    case "image":
      return p.caption ?? "[תמונה]";
  }
}

export function payloadButtons(p: OutboundPayload): string[] {
  if (p.type === "buttons") return p.buttons.map((b) => b.title);
  if (p.type === "template") return p.renderedButtons ?? [];
  return [];
}
