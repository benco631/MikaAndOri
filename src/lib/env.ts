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
  WHATSAPP_API_VERSION: z.string().default("v23.0"),
  WHATSAPP_APP_SECRET: z.string().optional().default(""),
  WHATSAPP_VERIFY_TOKEN: z.string().optional().default(""),

  NLU_MODE: z.enum(["rules", "claude"]).default("rules"),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),

  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
  APP_TIMEZONE: z.string().default("Asia/Jerusalem"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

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
  cached = parsed.data;
  return cached;
}

/** For tests: re-read process.env on next access. */
export function resetEnvCache() {
  cached = null;
}

/** True only when every safety condition for sending real WhatsApp messages holds. */
export function liveWhatsAppSendingEnabled(): boolean {
  const e = env();
  return e.WHATSAPP_MODE === "cloud" && e.WHATSAPP_LIVE_SEND_APPROVED === "yes";
}
