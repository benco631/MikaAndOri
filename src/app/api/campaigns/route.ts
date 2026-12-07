import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, readJson } from "@/lib/api";
import { env, liveWhatsAppSendingEnabled } from "@/lib/env";
import { audit } from "@/lib/audit";
import { listCampaigns, sendCampaign } from "@/lib/campaigns";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async () => NextResponse.json({ campaigns: await listCampaigns() }));

const Body = z.object({
  kind: z.enum(["SAVE_THE_DATE", "INVITATION", "FINAL_CONFIRMATION", "REMINDER"]),
  guestIds: z.array(z.string().max(40)).min(1).max(2000),
  name: z.string().max(120).optional(),
  resend: z.boolean().optional(),
  /** Required when real WhatsApp sending is enabled: the admin must type the number of guests. */
  liveConfirmation: z.string().optional(),
});

export const POST = adminRoute(async (req) => {
  const body = Body.parse(await readJson(req));
  if (env().WHATSAPP_MODE === "cloud") {
    if (!liveWhatsAppSendingEnabled()) {
      throw new HttpError(409, "שליחה אמיתית בוואטסאפ לא אושרה (WHATSAPP_LIVE_SEND_APPROVED). ההודעות לא יישלחו.");
    }
    if (body.liveConfirmation !== `שלח ${body.guestIds.length}`) {
      throw new HttpError(428, `לאישור שליחה אמיתית יש להקליד: שלח ${body.guestIds.length}`);
    }
    await audit("campaign.live_send_approved", { actor: "admin", details: { kind: body.kind, count: body.guestIds.length } });
  }
  const report = await sendCampaign(body.kind, body.guestIds, { resend: body.resend, name: body.name });
  return NextResponse.json({ report });
}, { limit: 30 });
