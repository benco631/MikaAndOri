import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1),
  APP_BASE_URL: z.string().default("http://localhost:3000"),

  ADMIN_PASSWORD_HASH: z.string().optional().default(""),
  ADMIN_PASSWORD: z.string().optional().default(""),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),

  WHATSAPP_MODE: z.enum(["simulator", "cloud"]).default("simulator"),
  WHATSAPP_LIVE_SEND_APPROVED: z.string().optional().default(""),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(""),
  WHATSAPP_ACCESS_TOKEN: z.string().optional().default(""),
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().optional().default(""),
  // Graph API v25.0 is supported until 2028-07-29 (developers.facebook.com/docs/graph-api/changelog/versions).
  WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/, "e.g. v25.0").default("v25.0"),
  WHATSAPP_APP_SECRET: z.string().optional().default(""),
  WHATSAPP_VERIFY_TOKEN: z.string().optional().default(""),

  NLU_MODE: z.enum(["rules", "claude"]).default("rules"),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),

  /**
   * "disabled" turns off every outgoing WhatsApp message (campaigns can't be sent, queued messages
   * wait) while the public RSVP website keeps working. Useful for cheap website-only hosting.
   */
  WHATSAPP_SENDING: z.enum(["enabled", "disabled"]).default("enabled"),
  /** "disabled" stops automatic reminder scheduling (the admin can still send a reminder campaign). */
  REMINDERS: z.enum(["enabled", "disabled"]).default("enabled"),

  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
  APP_TIMEZONE: z.string().default("Asia/Jerusalem"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** "yes" only behind a reverse proxy that overwrites X-Forwarded-For (used for rate limiting). */
  TRUST_PROXY: z.string().optional().default(""),
});

/** Values shipped in .env.example – never acceptable in production / live mode. */
export const DEV_DEFAULTS = {
  SESSION_SECRET: "dev-only-session-secret-change-me-0123456789abcdef",
  WHATSAPP_APP_SECRET: "dev-simulator-app-secret",
  WHATSAPP_VERIFY_TOKEN: "dev-verify-token",
};

/** Configuration problems that make the app unsafe to run. */
export function configProblems(e: z.infer<typeof EnvSchema>): string[] {
  const p: string[] = [];
  if (e.NODE_ENV === "production") {
    if (e.SESSION_SECRET === DEV_DEFAULTS.SESSION_SECRET) p.push("SESSION_SECRET is the development default");
    if (!e.ADMIN_PASSWORD_HASH) p.push("ADMIN_PASSWORD_HASH is required in production");
  }
  if (e.WHATSAPP_MODE === "cloud") {
    if (!e.WHATSAPP_APP_SECRET || e.WHATSAPP_APP_SECRET === DEV_DEFAULTS.WHATSAPP_APP_SECRET)
      p.push("WHATSAPP_APP_SECRET must be the real Meta app secret in cloud mode");
    if (e.WHATSAPP_VERIFY_TOKEN.length < 16 || e.WHATSAPP_VERIFY_TOKEN === DEV_DEFAULTS.WHATSAPP_VERIFY_TOKEN)
      p.push("WHATSAPP_VERIFY_TOKEN must be a random string of 16+ characters in cloud mode");
  }
  return p;
}

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

/** Validated environment. Throws a readable error on misconfiguration. */
export function env(): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const problems = configProblems(parsed.data);
  if (problems.length) throw new Error(`Unsafe configuration: ${problems.join("; ")}`);
  cached = parsed.data;
  return cached;
}

/** For tests: re-read process.env on next access. */
export function resetEnvCache() {
  cached = null;
}

/** False when WHATSAPP_SENDING=disabled: nothing is sent, queued messages wait. */
export function whatsappSendingEnabled(): boolean {
  return env().WHATSAPP_SENDING !== "disabled";
}

/** True only when every safety condition for sending real WhatsApp messages holds. */
export function liveWhatsAppSendingEnabled(): boolean {
  const e = env();
  return e.WHATSAPP_MODE === "cloud" && e.WHATSAPP_LIVE_SEND_APPROVED === "yes";
}
