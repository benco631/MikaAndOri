import { NextResponse } from "next/server";
import { adminRoute, readJson } from "@/lib/api";
import { createGuest, GuestFilterSchema, listGuests } from "@/lib/guests/service";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async (req) => {
  const filter = GuestFilterSchema.parse(Object.fromEntries([...req.nextUrl.searchParams].filter(([, v]) => v !== "")));
  const guests = await listGuests(filter);
  const groups = [...new Set(guests.map((g) => g.group).filter(Boolean))];
  return NextResponse.json({ guests, groups });
});

export const POST = adminRoute(async (req) => {
  const guest = await createGuest(await readJson(req));
  return NextResponse.json({ guest }, { status: 201 });
});
