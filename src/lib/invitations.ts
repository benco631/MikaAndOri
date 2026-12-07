/**
 * Template message payloads.
 *
 * Website flow (default): every message carries the guest's personal RSVP link – in the body
 * (last parameter) and/or as a dynamic URL button (https://<domain>/rsvp/{{1}}).
 * Legacy chatbot flow: the original invitation/reminder with quick-reply buttons.
 *
 * Body parameters of the link-based templates (must match the templates approved in Meta):
 *   SAVE_THE_DATE       {{1}} first name, {{2}} couple, {{3}} date,              {{4}} link
 *   INVITATION          {{1}} first name, {{2}} couple, {{3}} date + time,       {{4}} link   (image header)
 *   FINAL_CONFIRMATION  {{1}} first name, {{2}} couple, {{3}} date,              {{4}} link
 *   REMINDER            {{1}} first name, {{2}} couple, {{3}} RSVP deadline,     {{4}} link
 * ({{4}} only when "link in body" is on.)
 */
import type { CampaignKind, Guest } from "@/generated/prisma/client";
import { env } from "./env";
import { type Settings } from "./settings";
import { M } from "./conversation/messages";
import { firstName, weddingContext } from "./conversation/context";
import { BUTTONS } from "./conversation/types";
import { rsvpUrl } from "./rsvp/links";
import type { OutboundPayload } from "./whatsapp/types";

export { sendInvitations, type InviteReport } from "./campaigns";

const TEMPLATE_BUTTONS = [BUTTONS.RSVP_YES, BUTTONS.RSVP_NO, BUTTONS.RSVP_MAYBE];
const TEMPLATE_BUTTON_TITLES = ["מגיעים 🎉", "לא נוכל להגיע", "עדיין לא יודעים"];

/** Title of the website button, as it should be written in the template (max 25 characters). */
export const WEBSITE_BUTTON_TITLE = "לאישור הגעה";
/** Placeholder used for admin test messages and previews (opens the admin preview). */
export const PREVIEW_TOKEN = "preview";

export function absoluteMediaUrl(url: string): string {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  return env().APP_BASE_URL.replace(/\/$/, "") + url;
}

export function templateNameFor(kind: CampaignKind, s: Settings): string {
  switch (kind) {
    case "SAVE_THE_DATE":
      return s.saveTheDateTemplateName;
    case "INVITATION":
      return s.inviteTemplateName;
    case "FINAL_CONFIRMATION":
      return s.finalTemplateName;
    case "REMINDER":
      return s.reminderTemplateName;
  }
}

/** Hebrew template bodies with {{n}} placeholders – shown to the admin to copy into Meta. */
export function templateBodyText(kind: CampaignKind, withLink: boolean): string {
  const link = withLink ? " {{4}}" : "";
  switch (kind) {
    case "SAVE_THE_DATE":
      return `שלום {{1}}! 💍\n{{2}} מתחתנים ב{{3}} – שמרו את התאריך!\nנשמח לדעת אם תוכלו להגיע:${link || " (בקישור למטה)"}`;
    case "INVITATION":
      return `שלום {{1}}! 💍\n{{2}} שמחים להזמין אותך לחתונה שלהם ב{{3}}.\nלאישור הגעה ולכל הפרטים:${link || " (בקישור למטה)"}`;
    case "FINAL_CONFIRMATION":
      return `היי {{1}} 😊\nהחתונה של {{2}} מתקרבת ({{3}}).\nנשמח לאישור סופי של מספר המגיעים:${link || " (בקישור למטה)"}`;
    case "REMINDER":
      return `היי {{1}} 😊\nרק מזכירים – נשמח לאישור הגעה לחתונה של {{2}} עד {{3}}:${link || " (בקישור למטה)"}`;
  }
}

function fill(template: string, params: string[]): string {
  return template.replace(/\{\{(\d)\}\}/g, (_, n) => params[Number(n) - 1] ?? "");
}

function whenText(s: Settings): string {
  const w = weddingContext(s);
  return [w.dateText, w.time ? `בשעה ${w.time}` : ""].filter(Boolean).join(" ") || "התאריך יעודכן בקרוב";
}

/** Link-based template for one guest. `token` null → admin preview link (test messages only). */
export function buildLinkPayload(kind: CampaignKind, guest: Pick<Guest, "fullName"> & { rsvpToken: string | null }, s: Settings): OutboundPayload {
  const w = weddingContext(s);
  const token = guest.rsvpToken ?? PREVIEW_TOKEN;
  const url = rsvpUrl(token);
  const third =
    kind === "INVITATION" ? whenText(s) : kind === "REMINDER" ? w.deadlineText || "בהקדם" : w.dateText || "התאריך יעודכן בקרוב";
  const bodyParams = [firstName(guest.fullName), w.couple, third];
  if (s.templateLinkInBody) bodyParams.push(url);
  const withImage = (kind === "INVITATION" || kind === "SAVE_THE_DATE") && !!s.invitationImageUrl;
  return {
    type: "template",
    name: templateNameFor(kind, s),
    language: s.templateLanguage,
    headerImageUrl: withImage ? absoluteMediaUrl(s.invitationImageUrl) : undefined,
    bodyParams,
    urlButtons: s.templateUrlButton ? [{ index: 0, text: token }] : undefined,
    rendered: fill(templateBodyText(kind, s.templateLinkInBody), bodyParams).replace(" (בקישור למטה)", ""),
    renderedLinks: s.templateUrlButton || s.templateLinkInBody ? [{ title: WEBSITE_BUTTON_TITLE, url }] : undefined,
  };
}

// ── Legacy chatbot templates (guestFlow = "chatbot") ──

/**
 * Invitation template body parameters (must match the template approved in Meta):
 *  {{1}} guest first name, {{2}} couple, {{3}} date, {{4}} time, {{5}} venue + address, {{6}} custom message
 */
export function buildLegacyInvitationPayload(guest: Pick<Guest, "fullName">, s: Settings): OutboundPayload {
  const w = weddingContext(s);
  const name = firstName(guest.fullName);
  return {
    type: "template",
    name: s.inviteTemplateName,
    language: s.templateLanguage,
    headerImageUrl: s.invitationImageUrl ? absoluteMediaUrl(s.invitationImageUrl) : undefined,
    bodyParams: [name, w.couple, w.dateText, w.time, [w.venueName, w.venueAddress].filter(Boolean).join(", "), s.customInviteMessage || "🙂"],
    buttonPayloads: TEMPLATE_BUTTONS,
    rendered: M.invitationText({ firstName: name }, w, s.customInviteMessage),
    renderedButtons: TEMPLATE_BUTTON_TITLES,
  };
}

/** Legacy reminder template params: {{1}} first name, {{2}} couple, {{3}} date, {{4}} RSVP deadline */
export function buildLegacyReminderPayload(guest: Pick<Guest, "fullName">, s: Settings): OutboundPayload {
  const w = weddingContext(s);
  const name = firstName(guest.fullName);
  return {
    type: "template",
    name: s.reminderTemplateName,
    language: s.templateLanguage,
    bodyParams: [name, w.couple, w.dateText, w.deadlineText || "בהקדם"],
    buttonPayloads: TEMPLATE_BUTTONS,
    rendered: M.reminderText({ firstName: name }, w),
    renderedButtons: TEMPLATE_BUTTON_TITLES,
  };
}

type PayloadGuest = Pick<Guest, "fullName"> & { rsvpToken?: string | null };

/** Payload for a campaign kind, respecting the configured guest flow. */
export function buildPayload(kind: CampaignKind, guest: PayloadGuest, s: Settings): OutboundPayload {
  if (s.guestFlow === "chatbot") {
    if (kind === "INVITATION") return buildLegacyInvitationPayload(guest, s);
    if (kind === "REMINDER") return buildLegacyReminderPayload(guest, s);
  }
  return buildLinkPayload(kind, { fullName: guest.fullName, rsvpToken: guest.rsvpToken ?? null }, s);
}

export function buildInvitationPayload(guest: PayloadGuest, s: Settings): OutboundPayload {
  return buildPayload("INVITATION", guest, s);
}

export function buildReminderPayload(guest: PayloadGuest, s: Settings): OutboundPayload {
  return buildPayload("REMINDER", guest, s);
}
