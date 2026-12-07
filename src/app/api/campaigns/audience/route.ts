import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { prisma } from "@/lib/db";
import { receivedKinds } from "@/lib/campaigns";

export const dynamic = "force-dynamic";

/** Lightweight guest rows for choosing campaign recipients. */
export const GET = adminRoute(async () => {
  const [guests, received] = await Promise.all([
    prisma.guest.findMany({
      orderBy: { fullName: "asc" },
      take: 5000,
      select: { id: true, fullName: true, group: true, rsvpStatus: true, stdStatus: true, consentStatus: true, rsvpToken: true, inviteStatus: true },
    }),
    receivedKinds(),
  ]);
  return NextResponse.json({
    guests: guests.map(({ rsvpToken, ...g }) => ({ ...g, hasLink: !!rsvpToken, received: received[g.id] ?? {} })),
  });
});
