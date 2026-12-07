import { env } from "./env";
import { HttpError } from "./api";

/** Simulator endpoints exist only in simulator mode – never alongside the real Cloud API. */
export function assertSimulatorMode() {
  if (env().WHATSAPP_MODE !== "simulator") throw new HttpError(404, "הסימולטור זמין רק במצב פיתוח (WHATSAPP_MODE=simulator)");
}
