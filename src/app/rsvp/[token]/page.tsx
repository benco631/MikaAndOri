import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Guest } from "@/generated/prisma/client";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";
import { coupleNames, getSettings } from "@/lib/settings";
import { findGuestByToken, isWellFormedToken, recordLinkOpened } from "@/lib/rsvp/links";
import { lookupBlocked, recordFailedLookup } from "@/lib/rsvp/guard";
import { publicView } from "@/lib/rsvp/service";
import { stripEmoji } from "@/lib/rsvp/text";
import { PREVIEW_TOKEN } from "@/lib/invitations";
import { RsvpSite } from "./rsvp-site";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const s = await getSettings();
  return {
    title: `${stripEmoji(coupleNames(s))} · אישור הגעה`,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/** A sample guest for the admin preview – never stored. */
function previewGuest(): Guest {
  return {
    fullName: "אורח/ת לדוגמה",
    maxGuests: null,
    rsvpStatus: "PENDING",
    adults: null,
    children: null,
    stdStatus: "PENDING",
    stdAdults: null,
    stdChildren: null,
    dietary: null,
    guestMessage: null,
    dietChoices: [],
    veganMeals: null,
    vegetarianMeals: null,
    allergyDetails: null,
    needsTransport: null,
    transportPickup: null,
    rsvpLastSubmittedAt: null,
    stdRespondedAt: null,
  } as unknown as Guest;
}

export default async function RsvpPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const h = await headers();
  const admin = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  const settings = await getSettings();

  if (token === PREVIEW_TOKEN) {
    if (!admin) notFound();
    return <RsvpSite view={publicView(previewGuest(), settings)} token={token} mode="preview" />;
  }

  if (lookupBlocked(h)) notFound();
  if (!isWellFormedToken(token)) {
    recordFailedLookup(h);
    notFound();
  }
  const guest = await findGuestByToken(token);
  if (!guest) {
    recordFailedLookup(h);
    notFound();
  }
  // Admins opening a guest's page from the dashboard are not counted as the guest opening it.
  if (!admin) await recordLinkOpened(guest.id, guest.linkFirstOpenedAt);
  return <RsvpSite view={publicView(guest, settings)} token={token} mode={admin ? "admin" : "guest"} />;
}
