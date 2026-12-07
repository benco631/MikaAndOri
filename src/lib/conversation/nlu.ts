import { env } from "../env";
import { logger } from "../logger";
import { tryConsume } from "../usage";
import { interpretWithRules } from "./nlu-rules";
import { interpretWithClaude } from "./nlu-claude";
import type { Interpretation, Stage } from "./types";

export type NluResult = { interpretation: Interpretation; source: "rules" | "claude" | "rules_fallback" };

/**
 * Interpret a guest message. In "claude" mode Claude is used within the daily
 * AI budget; any failure or exhausted budget falls back to the rule parser.
 * Unambiguous button-like answers are handled by rules first to save calls.
 */
export async function interpret(text: string, stage: Stage, aiDailyLimit: number): Promise<NluResult> {
  const rules = interpretWithRules(text);
  const e = env();
  if (e.NLU_MODE !== "claude") return { interpretation: rules, source: "rules" };

  // Cheap, confident cases don't need the model.
  const trivial =
    !rules.ambiguous &&
    ["affirmative", "negative", "opt_out", "greeting_or_thanks"].includes(rules.intent) &&
    text.trim().length <= 12;
  if (trivial) return { interpretation: rules, source: "rules" };

  if (!(await tryConsume("ai_calls", aiDailyLimit))) {
    logger.warn("AI daily budget exhausted – using rule-based NLU");
    return { interpretation: rules, source: "rules_fallback" };
  }
  try {
    const interpretation = await interpretWithClaude(text, stage, e.ANTHROPIC_MODEL);
    return { interpretation, source: "claude" };
  } catch (err) {
    logger.warn("Claude NLU failed – using rule-based NLU", { reason: (err as Error).message });
    return { interpretation: rules, source: "rules_fallback" };
  }
}
