import { describe, it, expect, afterEach } from "vitest";
import { normalizePhone, formatPhoneDisplay, maskPhone } from "@/lib/phone";
import { buildCloudRequestBody, sanitizeTemplateParam, CloudWhatsAppProvider } from "@/lib/whatsapp/cloud";
import { verifySignature } from "@/lib/whatsapp/webhook";
import { signPayload } from "@/lib/whatsapp/simulator";
import { resetEnvCache } from "@/lib/env";
import { redact } from "@/lib/logger";

describe("Israeli phone normalization", () => {
  it.each([
    ["050-1234567", "+972501234567"],
    ["0501234567", "+972501234567"],
    ["050 123 4567", "+972501234567"],
    ["+972-50-123-4567", "+972501234567"],
    ["972501234567", "+972501234567"],
    ["00972501234567", "+972501234567"],
    ["+9720501234567", "+972501234567"],
    ["501234567", "+972501234567"], // Excel dropped the leading 0
    ["‏054-7654321", "+972547654321"],
    ["03-1234567", "+97231234567"], // landline
    ["+1 212 555 0123", "+12125550123"],
  ])("%s → %s", (input, expected) => {
    expect(normalizePhone(input)).toEqual({ ok: true, e164: expected });
  });

  it.each(["", "abc", "123", "050-12", "+972 12"])("rejects %j", (input) => {
    expect(normalizePhone(input).ok).toBe(false);
  });

  it("formats and masks", () => {
    expect(formatPhoneDisplay("+972501234567")).toBe("050-123-4567");
    expect(maskPhone("+972501234567")).toBe("+97250****567");
  });
});

describe("WhatsApp Cloud API request bodies", () => {
  it("interactive buttons are trimmed to API limits", () => {
    const body = buildCloudRequestBody("+972501234567", {
      type: "buttons",
      text: "שאלה",
      buttons: [
        { id: "a", title: "כותרת ארוכה מאוד מעבר לעשרים תווים" },
        { id: "b", title: "2" },
        { id: "c", title: "3" },
        { id: "d", title: "4" },
      ],
    }) as { to: string; interactive: { action: { buttons: { reply: { title: string } }[] } } };
    expect(body.to).toBe("972501234567");
    expect(body.interactive.action.buttons).toHaveLength(3);
    expect(body.interactive.action.buttons[0].reply.title.length).toBeLessThanOrEqual(20);
  });

  it("template with image header, params and quick-reply payloads", () => {
    const body = buildCloudRequestBody("+972501234567", {
      type: "template",
      name: "wedding_invitation",
      language: "he",
      headerImageUrl: "https://example.com/i.jpg",
      bodyParams: ["דנה", "שורה\nשנייה", ""],
      buttonPayloads: ["rsvp_yes", "rsvp_no"],
      rendered: "",
    }) as { template: { components: { type: string; parameters: { text?: string }[] }[] } };
    const types = body.template.components.map((c) => c.type);
    expect(types).toEqual(["header", "body", "button", "button"]);
    const params = body.template.components[1].parameters.map((p) => p.text);
    expect(params).toEqual(["דנה", "שורה שנייה", "-"]);
  });

  it("sanitizes template params", () => {
    expect(sanitizeTemplateParam("a\t\tb      c")).toBe("a b   c");
  });
});

describe("safety latch for real WhatsApp sending", () => {
  afterEach(() => {
    process.env.WHATSAPP_MODE = "simulator";
    process.env.WHATSAPP_LIVE_SEND_APPROVED = "";
    resetEnvCache();
  });

  it("refuses to send in cloud mode without explicit approval", async () => {
    process.env.WHATSAPP_MODE = "cloud";
    process.env.WHATSAPP_LIVE_SEND_APPROVED = "";
    resetEnvCache();
    await expect(new CloudWhatsAppProvider().send("+972501234567", { type: "text", text: "x" })).rejects.toMatchObject({
      code: "not_approved",
      retryable: false,
    });
  });

  it("'true' is not 'yes' – approval must be explicit", async () => {
    process.env.WHATSAPP_MODE = "cloud";
    process.env.WHATSAPP_LIVE_SEND_APPROVED = "true";
    resetEnvCache();
    await expect(new CloudWhatsAppProvider().send("+972501234567", { type: "text", text: "x" })).rejects.toMatchObject({ code: "not_approved" });
  });
});

describe("webhook signature", () => {
  it("accepts a valid signature and rejects tampering", () => {
    const body = JSON.stringify({ hello: "עולם" });
    const sig = signPayload(body, "secret");
    expect(verifySignature(body, sig, "secret")).toBe(true);
    expect(verifySignature(body + " ", sig, "secret")).toBe(false);
    expect(verifySignature(body, sig, "other")).toBe(false);
    expect(verifySignature(body, null, "secret")).toBe(false);
    expect(verifySignature(body, "sha256=00", "secret")).toBe(false);
  });
});

describe("log redaction", () => {
  it("removes phone numbers and sensitive keys", () => {
    const out = JSON.stringify(redact({ msg: "send to +972501234567 failed", phone: "+972501234567", token: "abc", guestId: "g1" }));
    expect(out).not.toContain("501234567");
    expect(out).not.toContain("abc");
    expect(out).toContain("g1");
  });
});
