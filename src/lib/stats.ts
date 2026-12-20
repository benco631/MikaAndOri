import { prisma } from "./db";

export type Stats = Awaited<ReturnType<typeof computeStats>>;

export async function computeStats() {
  const guests = await prisma.guest.findMany({
    select: {
      group: true,
      rsvpStatus: true,
      inviteStatus: true,
      consentStatus: true,
      maxGuests: true,
      adults: true,
      children: true,
      totalAttendees: true,
      needsAttention: true,
      rsvpToken: true,
      linkFirstOpenedAt: true,
      rsvpSource: true,
      rsvpLastSubmittedAt: true,
      dietary: true,
      guestMessage: true,
      stdStatus: true,
      stdAdults: true,
      stdChildren: true,
      dietChoices: true,
      veganMeals: true,
      vegetarianMeals: true,
      kidsMeals: true,
      allergyDetails: true,
      needsTransport: true,
      transportPickup: true,
    },
  });
  const failedMessages = await prisma.message.count({ where: { direction: "OUTBOUND", status: "FAILED" } });

  const by = <K extends string>(key: (g: (typeof guests)[number]) => K) =>
    guests.reduce<Record<string, number>>((acc, g) => ((acc[key(g)] = (acc[key(g)] ?? 0) + 1), acc), {});

  const confirmed = guests.filter((g) => g.rsvpStatus === "CONFIRMED");
  const invited = guests.filter((g) => g.inviteStatus !== "NOT_SENT");
  const delivered = guests.filter((g) => ["SENT", "DELIVERED", "READ"].includes(g.inviteStatus));
  const responded = invited.filter((g) => g.rsvpStatus !== "PENDING");
  const capacityKnown = guests.filter((g) => g.maxGuests !== null);

  const groups = new Map<string, { group: string; contacts: number; confirmedGuests: number; adults: number; children: number; declined: number; pending: number; undecided: number; capacity: number }>();
  for (const g of guests) {
    const key = g.group || "ללא קבוצה";
    const row = groups.get(key) ?? { group: key, contacts: 0, confirmedGuests: 0, adults: 0, children: 0, declined: 0, pending: 0, undecided: 0, capacity: 0 };
    row.contacts++;
    row.capacity += g.maxGuests ?? 0;
    if (g.rsvpStatus === "CONFIRMED") {
      row.confirmedGuests += g.totalAttendees ?? 0;
      row.adults += g.adults ?? 0;
      row.children += g.children ?? 0;
    } else if (g.rsvpStatus === "DECLINED") row.declined++;
    else if (g.rsvpStatus === "UNDECIDED") row.undecided++;
    else row.pending++;
    groups.set(key, row);
  }

  const sum = (k: "adults" | "children" | "totalAttendees") => confirmed.reduce((a, g) => a + (g[k] ?? 0), 0);
  const stdLikely = guests.filter((g) => g.stdStatus === "CONFIRMED");

  return {
    totalContacts: guests.length,
    invitedCapacity: capacityKnown.reduce((a, g) => a + (g.maxGuests ?? 0), 0),
    capacityKnownFor: capacityKnown.length,
    confirmedAttendees: sum("totalAttendees"),
    confirmedAdults: sum("adults"),
    confirmedChildren: sum("children"),
    confirmedContacts: confirmed.length,
    declined: guests.filter((g) => g.rsvpStatus === "DECLINED").length,
    undecided: guests.filter((g) => g.rsvpStatus === "UNDECIDED").length,
    awaitingResponse: delivered.filter((g) => g.rsvpStatus === "PENDING").length,
    notInvited: guests.filter((g) => g.inviteStatus === "NOT_SENT").length,
    failedDeliveries: guests.filter((g) => g.inviteStatus === "FAILED").length,
    failedMessages,
    responseRate: invited.length ? Math.round((responded.length / invited.length) * 100) : 0,
    needsAttention: guests.filter((g) => g.needsAttention).length,
    noConsent: guests.filter((g) => g.consentStatus === "UNKNOWN").length,
    optedOut: guests.filter((g) => g.consentStatus === "OPTED_OUT").length,
    byInvite: by((g) => g.inviteStatus),
    groups: [...groups.values()].sort((a, b) => b.contacts - a.contacts),
    /** Save the Date answers – an estimate only, never part of the confirmed numbers above. */
    saveTheDate: {
      likely: stdLikely.length,
      likelyPeople: stdLikely.reduce((a, g) => a + (g.stdAdults ?? 0) + (g.stdChildren ?? 0), 0),
      unlikely: guests.filter((g) => g.stdStatus === "DECLINED").length,
      unsure: guests.filter((g) => g.stdStatus === "UNDECIDED").length,
      noAnswer: guests.filter((g) => g.stdStatus === "PENDING").length,
    },
    /** Catering and transportation – confirmed (final) guests only. */
    requirements: requirementStats(confirmed),
    website: {
      withLink: guests.filter((g) => g.rsvpToken).length,
      opened: guests.filter((g) => g.linkFirstOpenedAt).length,
      answeredOnline: guests.filter((g) => g.rsvpSource === "web").length,
      dietaryRequests: confirmed.filter((g) => g.dietChoices.some((c) => c !== "none") || g.dietary).length,
      guestMessages: guests.filter((g) => g.guestMessage).length,
      lastSubmissionAt: guests.reduce<Date | null>((a, g) => (g.rsvpLastSubmittedAt && (!a || g.rsvpLastSubmittedAt > a) ? g.rsvpLastSubmittedAt : a), null),
    },
  };
}

type ReqGuest = {
  totalAttendees: number | null;
  dietChoices: string[];
  veganMeals: number | null;
  vegetarianMeals: number | null;
  kidsMeals?: number | null;
  allergyDetails: string | null;
  needsTransport: boolean | null;
  transportPickup: string | null;
};

export function requirementStats(confirmed: ReqGuest[]) {
  const transport = confirmed.filter((g) => g.needsTransport === true);
  const pickups = new Map<string, { location: string; guests: number; people: number }>();
  for (const g of transport) {
    const location = (g.transportPickup ?? "").trim() || "לא צוין";
    const key = location.toLocaleLowerCase("he");
    const row = pickups.get(key) ?? { location, guests: 0, people: 0 };
    row.guests++;
    row.people += g.totalAttendees ?? 0;
    pickups.set(key, row);
  }
  return {
    veganMeals: confirmed.reduce((a, g) => a + (g.dietChoices.includes("vegan") ? (g.veganMeals ?? 0) : 0), 0),
    vegetarianMeals: confirmed.reduce((a, g) => a + (g.dietChoices.includes("vegetarian") ? (g.vegetarianMeals ?? 0) : 0), 0),
    kidsMeals: confirmed.reduce((a, g) => a + (g.dietChoices.includes("kids") ? (g.kidsMeals ?? 0) : 0), 0),
    kidsMealGuests: confirmed.filter((g) => g.dietChoices.includes("kids")).length,
    veganGuests: confirmed.filter((g) => g.dietChoices.includes("vegan")).length,
    vegetarianGuests: confirmed.filter((g) => g.dietChoices.includes("vegetarian")).length,
    allergyGuests: confirmed.filter((g) => g.dietChoices.includes("allergy")).length,
    allergies: confirmed.filter((g) => g.dietChoices.includes("allergy") && g.allergyDetails).map((g) => g.allergyDetails as string),
    noSpecialDiet: confirmed.filter((g) => g.dietChoices.includes("none")).length,
    transportGuests: transport.length,
    transportPeople: transport.reduce((a, g) => a + (g.totalAttendees ?? 0), 0),
    noTransport: confirmed.filter((g) => g.needsTransport === false).length,
    pickupLocations: [...pickups.values()].sort((a, b) => b.people - a.people || a.location.localeCompare(b.location, "he")),
  };
}
