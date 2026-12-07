import { env, whatsappSendingEnabled } from "@/lib/env";
import { getSettings } from "@/lib/settings";
import { CAMPAIGN_KINDS } from "@/lib/campaigns";
import { WEBSITE_BUTTON_TITLE, templateBodyText, templateNameFor } from "@/lib/invitations";
import { CampaignsClient } from "./campaigns-client";

export const dynamic = "force-dynamic";

export default async function CampaignsPage() {
  const s = await getSettings();
  const base = env().APP_BASE_URL.replace(/\/$/, "");
  const templates = Object.fromEntries(
    CAMPAIGN_KINDS.map((k) => [
      k,
      {
        name: templateNameFor(k, s),
        body: s.guestFlow === "chatbot" && (k === "INVITATION" || k === "REMINDER") ? "(תבנית הבוט הישנה – ראו docs/WHATSAPP_SETUP.md)" : templateBodyText(k, s.templateLinkInBody),
        image: (k === "INVITATION" || k === "SAVE_THE_DATE") && !!s.invitationImageUrl,
      },
    ]),
  );
  return (
    <CampaignsClient
      cloudMode={env().WHATSAPP_MODE === "cloud"}
      sendingEnabled={whatsappSendingEnabled()}
      templates={templates}
      language={s.templateLanguage}
      urlButton={s.templateUrlButton ? { title: WEBSITE_BUTTON_TITLE, url: `${base}/rsvp/{{1}}` } : null}
    />
  );
}
