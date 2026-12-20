/**
 * The RSVP questionnaire's optional questions (dietary requirements, transportation) and their
 * rules. Pure and dependency-free: the same function validates the form in the browser and the
 * submission on the server, so both always agree.
 */

export const DIET_OPTIONS = [
  { value: "none", label: "ללא דרישות מיוחדות" },
  { value: "vegan", label: "טבעוני" },
  { value: "vegetarian", label: "צמחוני" },
  { value: "allergy", label: "אלרגיה למזון" },
] as const;
export type DietChoice = (typeof DIET_OPTIONS)[number]["value"];
export const DIET_VALUES = DIET_OPTIONS.map((o) => o.value) as DietChoice[];
export const DIET_LABEL: Record<DietChoice, string> = Object.fromEntries(DIET_OPTIONS.map((o) => [o.value, o.label])) as Record<DietChoice, string>;

export const QUESTION_TEXT = {
  diet: "האם יש דרישות מיוחדות לגבי האוכל?",
  allergy: "לאיזה מזון קיימת אלרגיה?",
  veganMeals: "כמה מנות טבעוניות?",
  vegetarianMeals: "כמה מנות צמחוניות?",
  transport: "האם תצטרכו הסעה לחתונה?",
  pickup: "מאיפה תצטרכו הסעה?",
} as const;

export const ALLERGY_MAX = 300;
export const PICKUP_MAX = 200;

export type QuestionConfig = {
  askDietary: boolean;
  dietaryRequired: boolean;
  askTransport: boolean;
  transportRequired: boolean;
};

export type ExtrasInput = {
  dietChoices?: string[] | null;
  veganMeals?: number | null;
  vegetarianMeals?: number | null;
  allergyDetails?: string | null;
  needsTransport?: boolean | null;
  transportPickup?: string | null;
};

export type Extras = {
  dietChoices: DietChoice[];
  veganMeals: number | null;
  vegetarianMeals: number | null;
  allergyDetails: string | null;
  needsTransport: boolean | null;
  transportPickup: string | null;
};

export const EMPTY_EXTRAS: Extras = { dietChoices: [], veganMeals: null, vegetarianMeals: null, allergyDetails: null, needsTransport: null, transportPickup: null };

export type ExtrasField = "diet" | "veganMeals" | "vegetarianMeals" | "allergy" | "transport" | "pickup";

export class ExtrasError extends Error {
  constructor(
    public code: string,
    public field: ExtrasField,
    message: string,
  ) {
    super(message);
  }
}

const text = (s: string | null | undefined, max: number) => {
  const t = (s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  return t || null;
};

/** Toggle a diet option, keeping "none" exclusive. */
export function toggleDiet(current: DietChoice[], value: DietChoice): DietChoice[] {
  if (current.includes(value)) return current.filter((v) => v !== value);
  if (value === "none") return ["none"];
  return [...current.filter((v) => v !== "none"), value];
}

/**
 * Validate and normalize the extras of a CONFIRMED final answer for a party of `total` people.
 * Questions the admin turned off are returned as null (callers keep the stored value untouched).
 * Throws ExtrasError naming the first field to fix.
 */
export function validateExtras(input: ExtrasInput, cfg: QuestionConfig, total: number): { diet: Pick<Extras, "dietChoices" | "veganMeals" | "vegetarianMeals" | "allergyDetails"> | null; transport: Pick<Extras, "needsTransport" | "transportPickup"> | null } {
  let diet: ReturnType<typeof validateExtras>["diet"] = null;
  if (cfg.askDietary) {
    const raw = input.dietChoices ?? [];
    if (!Array.isArray(raw) || raw.some((v) => !DIET_VALUES.includes(v as DietChoice))) throw new ExtrasError("diet_invalid", "diet", "בחירה לא תקינה בשאלת האוכל");
    const choices = DIET_VALUES.filter((v) => raw.includes(v)); // dedupe + stable order
    if (choices.includes("none") && choices.length > 1) throw new ExtrasError("diet_none_exclusive", "diet", "״ללא דרישות מיוחדות״ לא יכול להיבחר יחד עם אפשרויות אחרות");
    if (cfg.dietaryRequired && choices.length === 0) throw new ExtrasError("diet_required", "diet", "נא לענות על שאלת האוכל");
    const meals = (v: number | null | undefined, field: "veganMeals" | "vegetarianMeals", label: string) => {
      if (v === null || v === undefined || !Number.isInteger(v) || v < 1 || v > total) {
        throw new ExtrasError(`${field}_invalid`, field, `נא לבחור כמה מנות ${label} (בין 1 ל-${total})`);
      }
      return v;
    };
    const veganMeals = choices.includes("vegan") ? meals(input.veganMeals, "veganMeals", "טבעוניות") : null;
    const vegetarianMeals = choices.includes("vegetarian") ? meals(input.vegetarianMeals, "vegetarianMeals", "צמחוניות") : null;
    if ((veganMeals ?? 0) + (vegetarianMeals ?? 0) > total) {
      throw new ExtrasError("meals_over_total", "vegetarianMeals", `סך המנות הטבעוניות והצמחוניות גדול ממספר המגיעים (${total})`);
    }
    let allergyDetails: string | null = null;
    if (choices.includes("allergy")) {
      allergyDetails = text(input.allergyDetails, ALLERGY_MAX);
      if (!allergyDetails) throw new ExtrasError("allergy_required", "allergy", "נא לפרט לאיזה מזון קיימת אלרגיה");
    }
    diet = { dietChoices: choices, veganMeals, vegetarianMeals, allergyDetails };
  }

  let transport: ReturnType<typeof validateExtras>["transport"] = null;
  if (cfg.askTransport) {
    const needs = input.needsTransport;
    if (needs !== true && needs !== false && needs !== null && needs !== undefined) throw new ExtrasError("transport_invalid", "transport", "בחירה לא תקינה בשאלת ההסעה");
    if ((needs === null || needs === undefined) && cfg.transportRequired) throw new ExtrasError("transport_required", "transport", "נא לענות אם תצטרכו הסעה");
    let pickup: string | null = null;
    if (needs === true) {
      pickup = text(input.transportPickup, PICKUP_MAX);
      if (!pickup) throw new ExtrasError("pickup_required", "pickup", "נא לכתוב מאיפה תצטרכו הסעה");
    }
    transport = { needsTransport: needs ?? null, transportPickup: pickup };
  }
  return { diet, transport };
}

/** Short Hebrew summary of the dietary answer ("טבעוני (2 מנות) · אלרגיה: בוטנים"). */
export function dietSummary(e: Pick<Extras, "dietChoices" | "veganMeals" | "vegetarianMeals" | "allergyDetails">): string {
  const parts: string[] = [];
  for (const c of e.dietChoices as DietChoice[]) {
    if (c === "vegan") parts.push(`טבעוני${e.veganMeals ? ` (${e.veganMeals} ${e.veganMeals === 1 ? "מנה" : "מנות"})` : ""}`);
    else if (c === "vegetarian") parts.push(`צמחוני${e.vegetarianMeals ? ` (${e.vegetarianMeals} ${e.vegetarianMeals === 1 ? "מנה" : "מנות"})` : ""}`);
    else if (c === "allergy") parts.push(`אלרגיה${e.allergyDetails ? `: ${e.allergyDetails}` : ""}`);
    else parts.push(DIET_LABEL[c]);
  }
  return parts.join(" · ");
}

/** Every question's first problem at once (dietary and transportation are checked separately). */
export function extrasErrors(input: ExtrasInput, cfg: QuestionConfig, total: number): Partial<Record<ExtrasField, string>> {
  const out: Partial<Record<ExtrasField, string>> = {};
  const check = (c: QuestionConfig) => {
    try {
      validateExtras(input, c, total);
    } catch (e) {
      if (!(e instanceof ExtrasError)) throw e;
      out[e.field] = e.message;
    }
  };
  check({ ...cfg, askTransport: false });
  check({ ...cfg, askDietary: false });
  return out;
}
