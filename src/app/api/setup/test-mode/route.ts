import { NextResponse } from "next/server";
import { adminRoute, HttpError, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { TestModeError, TestModeInputSchema, updateTestMode } from "@/lib/setup";

export const PUT = adminRoute(async (req) => {
  const input = TestModeInputSchema.parse(await readJson(req));
  try {
    const result = await updateTestMode(input);
    await audit(result.enabled ? "setup.test_mode_on" : "setup.test_mode_off", { actor: "admin", details: { recipients: result.recipients.length } });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof TestModeError) throw new HttpError(400, err.message);
    throw err;
  }
}, { limit: 30 });
