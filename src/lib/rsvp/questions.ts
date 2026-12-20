/**
 * The RSVP questionnaire's optional questions (dietary requirements, transportation) and their
 * rules. Pure and dependency-free: the same function validates the form in the browser and the
 * submission on the server, so both always agree.
 */

export const DIET_OPTIONS = [
  { value: "none", label: "ללא דרישות מיוחדות" },
  { value: "vegan", label: "מנה טבעונית" },
  { value: "vegetarian", label: "מנה צמחונית" },
  { value: "kids", label: "מנת ילדים (גילאי 3–10)" },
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
  kidsMeals: "כמה מנות ילדים?",
  transport: "האם תצטרכו הסעה לחתונה?",
  pickup: "מאיפה תצטרכו הסעה?",
} as const;

export const ALLERGY_MAX = 300;

/** Party size bounds on the website (each guest's own limit can only lower them). */
export const MIN_ADULTS = 1;
export const MAX_ADULTS = 10;
export const MAX_CHILDREN = 10;

/** The counted special meals, in the order they are shown. */
export const MEALS = [
  { choice: "vegan", field: "veganMeals", label: "טבעוניות" },
  { choice: "vegetarian", field: "vegetarianMeals", label: "צמחוניות" },
  { choice: "kids", field: "kidsMeals", label: "ילדים" },
] as const;
export type MealField = (typeof MEALS)[number]["field"];

/**
 * How far each counter may go for a party with this capacity: adults 1–10, children 0–10,
 * and adults + children never above the guest's own limit.
 */
export function partyBounds(limit: number, adults: number, children: number) {
  return {
    maxAdults: Math.max(MIN_ADULTS, Math.min(MAX_ADULTS, limit - children)),
    maxChildren: Math.max(0, Math.min(MAX_CHILDREN, limit - adults)),
  };
}

/**
 * The largest value one meal counter may take: the meals together never exceed the party,
 * and children's meals never exceed the children. At least 1 while the meal is selected.
 */
export function mealMax(field: MealField, counts: Partial<Record<MealField, number | null>>, total: number, children: number): number {
  const others = MEALS.filter((m) => m.field !== field).reduce((a, m) => a + (counts[m.field] ?? 0), 0);
  const cap = field === "kidsMeals" ? Math.min(children, total - others) : total - others;
  return Math.max(1, cap);
}

/** Shrink selected meal counts so they fit a smaller party (each stays at least 1). */
export function fitMeals<T extends Partial<Record<MealField, number | null>>>(counts: T, total: number, children: number): T {
  const out = { ...counts };
  let left = total;
  // Children's meals first: they have the tighter limit.
  for (const field of ["kidsMeals", "veganMeals", "vegetarianMeals"] as const) {
    const v = out[field];
    if (v === null || v === undefined) continue;
    const cap = field === "kidsMeals" ? Math.min(children, left) : left;
    const next = Math.max(1, Math.min(v, cap));
    (out as Record<MealField, number | null>)[field] = next;
    left = Math.max(0, left - next);
  }
  return out;
}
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
  kidsMeals?: number | null;
  allergyDetails?: string | null;
  needsTransport?: boolean | null;
  transportPickup?: string | null;
};

export type Extras = {
  dietChoices: DietChoice[];
  veganMeals: number | null;
  vegetarianMeals: number | null;
  kidsMeals: number | null;
  allergyDetails: string | null;
  needsTransport: boolean | null;
  transportPickup: string | null;
};

export const EMPTY_EXTRAS: Extras = { dietChoices: [], veganMeals: null, vegetarianMeals: null, kidsMeals: null, allergyDetails: null, needsTransport: null, transportPickup: null };

export type DietExtras = Pick<Extras, "dietChoices" | "veganMeals" | "vegetarianMeals" | "kidsMeals" | "allergyDetails">;

export type ExtrasField = "diet" | MealField | "allergy" | "transport" | "pickup";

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
 * Validate and normalize the extras of a CONFIRMED final answer for a party of `total` people,
 * `children` of them children. Questions the admin turned off are returned as null (callers keep
 * the stored value untouched). Throws ExtrasError naming the first field to fix.
 */
export function validateExtras(
  input: ExtrasInput,
  cfg: QuestionConfig,
  total: number,
  children = total,
): { diet: DietExtras | null; transport: Pick<Extras, "needsTransport" | "transportPickup"> | null } {
  let diet: ReturnType<typeof validateExtras>["diet"] = null;
  if (cfg.askDietary) {
    const raw = input.dietChoices ?? [];
    if (!Array.isArray(raw) || raw.some((v) => !DIET_VALUES.includes(v as DietChoice))) throw new ExtrasError("diet_invalid", "diet", "בחירה לא תקינה בשאלת האוכל");
    const choices = DIET_VALUES.filter((v) => raw.includes(v)); // dedupe + stable order
    if (choices.includes("none") && choices.length > 1) throw new ExtrasError("diet_none_exclusive", "diet", "״ללא דרישות מיוחדות״ לא יכול להיבחר יחד עם אפשרויות אחרות");
    if (cfg.dietaryRequired && choices.length === 0) throw new ExtrasError("diet_required", "diet", "נא לענות על שאלת האוכל");
    if (choices.includes("kids") && children < 1) {
      throw new ExtrasError("kidsMeals_no_children", "kidsMeals", "מנות ילדים אפשר להזמין רק כשמגיעים ילדים");
    }
    const counts: Record<MealField, number | null> = { veganMeals: null, vegetarianMeals: null, kidsMeals: null };
    for (const m of MEALS) {
      if (!choices.includes(m.choice)) continue;
      const max = m.field === "kidsMeals" ? Math.min(total, children) : total;
      const v = input[m.field];
      if (v === null || v === undefined || !Number.isInteger(v) || v < 1 || v > max) {
        throw new ExtrasError(`${m.field}_invalid`, m.field, `נא לבחור כמה מנות ${m.label} (בין 1 ל-${max})`);
      }
      counts[m.field] = v;
    }
    const special = MEALS.reduce((a, m) => a + (counts[m.field] ?? 0), 0);
    if (special > total) {
      const last = [...MEALS].reverse().find((m) => counts[m.field] !== null)!;
      throw new ExtrasError("meals_over_total", last.field, `סך המנות המיוחדות (${special}) גדול ממספר המגיעים (${total})`);
    }
    const { veganMeals, vegetarianMeals, kidsMeals } = counts;
    let allergyDetails: string | null = null;
    if (choices.includes("allergy")) {
      allergyDetails = text(input.allergyDetails, ALLERGY_MAX);
      if (!allergyDetails) throw new ExtrasError("allergy_required", "allergy", "נא לפרט לאיזה מזון קיימת אלרגיה");
    }
    diet = { dietChoices: choices, veganMeals, vegetarianMeals, kidsMeals, allergyDetails };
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
export function dietSummary(e: Pick<Extras, "dietChoices" | "veganMeals" | "vegetarianMeals" | "allergyDetails"> & { kidsMeals?: number | null }): string {
  const parts: string[] = [];
  const n = (v: number | null | undefined) => (v ? ` (${v} ${v === 1 ? "מנה" : "מנות"})` : "");
  for (const c of e.dietChoices as DietChoice[]) {
    if (c === "vegan") parts.push(`טבעוני${n(e.veganMeals)}`);
    else if (c === "vegetarian") parts.push(`צמחוני${n(e.vegetarianMeals)}`);
    else if (c === "kids") parts.push(`מנות ילדים${n(e.kidsMeals)}`);
    else if (c === "allergy") parts.push(`אלרגיה${e.allergyDetails ? `: ${e.allergyDetails}` : ""}`);
    else parts.push(DIET_LABEL[c]);
  }
  return parts.join(" · ");
}

/** Every question's first problem at once (dietary and transportation are checked separately). */
export function extrasErrors(input: ExtrasInput, cfg: QuestionConfig, total: number, children = total): Partial<Record<ExtrasField, string>> {
  const out: Partial<Record<ExtrasField, string>> = {};
  const check = (c: QuestionConfig) => {
    try {
      validateExtras(input, c, total, children);
    } catch (e) {
      if (!(e instanceof ExtrasError)) throw e;
      out[e.field] = e.message;
    }
  };
  check({ ...cfg, askTransport: false });
  check({ ...cfg, askDietary: false });
  return out;
}
