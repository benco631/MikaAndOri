import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, readJson } from "@/lib/api";
import { setTakeover } from "@/lib/guests/service";

export const POST = adminRoute<{ id: string }>(async (req, { id }) => {
  const { on } = z.object({ on: z.boolean() }).parse(await readJson(req));
  const guest = await setTakeover(id, on);
  return NextResponse.json({ guest });
});
