import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { TestModeError, sendTestMessage } from "@/lib/setup";

const Body = z.object({ phone: z.string().max(40), confirm: z.string().max(40).optional() });

export const POST = adminRoute(async (req) => {
  const { phone, confirm } = Body.parse(await readJson(req));
  try {
    const result = await sendTestMessage(phone, confirm);
    await audit("setup.test_message", { actor: "admin", details: { ok: result.ok, mode: "mode" in result ? result.mode : undefined } });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof TestModeError) throw new HttpError(400, err.message);
    throw err;
  }
}, { limit: 5 });
