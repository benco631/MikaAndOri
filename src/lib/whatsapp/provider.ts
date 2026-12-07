import { env } from "../env";
import { CloudWhatsAppProvider } from "./cloud";
import { SimulatorWhatsAppProvider } from "./simulator";
import type { WhatsAppProvider } from "./types";

let override: WhatsAppProvider | null = null;

export function getWhatsAppProvider(): WhatsAppProvider {
  if (override) return override;
  return env().WHATSAPP_MODE === "cloud" ? new CloudWhatsAppProvider() : new SimulatorWhatsAppProvider();
}

/** Tests only. */
export function setWhatsAppProviderForTests(p: WhatsAppProvider | null) {
  override = p;
}
