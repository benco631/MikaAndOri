/**
 * Deterministic Hebrew RSVP parser.
 *
 * Used in local development (no API key needed), in tests, and as the
 * fallback when Claude is unavailable or over budget. It extracts only what
 * is explicitly stated – it never guesses a breakdown of adults/children.
 */
import type { Interpretation, Intent } from "./types";

const NUMBER_WORDS: Record<string, number> = {
  אחד: 1, אחת: 1,
  שניים: 2, שנים: 2, שתיים: 2, שתים: 2, שני: 2, שתי: 2,
  שלושה: 3, שלוש: 3, שלושת: 3, שלש: 3,
  ארבעה: 4, ארבע: 4, ארבעת: 4,
  חמישה: 5, חמש: 5, חמשת: 5,
  שישה: 6, שש: 6, ששת: 6,
  שבעה: 7, שבע: 7, שבעת: 7,
  שמונה: 8, שמונת: 8,
  תשעה: 9, תשע: 9, תשעת: 9,
  עשרה: 10, עשר: 10, עשרת: 10,
};
const COLLECTIVE: Record<string, number> = { שנינו: 2, שתינו: 2, שלושתנו: 3, ארבעתנו: 4, חמשתנו: 5, ששתנו: 6 };

const CHILD_SINGULAR = new Set(["ילד", "ילדה", "תינוק", "תינוקת", "פעוט", "פעוטה"]);
const CHILD_PLURAL = new Set(["ילדים", "ילדות", "תינוקות", "ילדינו", "ילדיי", "ילדי", "הקטנים", "קטנים", "פעוטות"]);
const ADULT_WORDS = new Set(["מבוגר", "מבוגרת", "מבוגרים", "מבוגרות", "גדולים"]);
const PEOPLE_WORDS = new Set(["אנשים", "נפשות", "איש", "אורחים", "מוזמנים", "סועדים"]);
const PARTNER_WORDS = new Set(["אשתי", "אישתי", "בעלי", "זוגתי", "ארוסתי", "ארוסי", "חברתי", "חברי", "אשה", "אישה", "הבעל", "פרטנר", "פרטנרית", "הגברת"]);
const PARTNER_PHRASES = ["בן זוגי", "בת זוגי", "בן הזוג", "בת הזוג", "החבר שלי", "החברה שלי", "בן הזוג שלי", "בת הזוג שלי", "האישה שלי", "הבעל שלי"];
const ALONE_WORDS = new Set(["לבד", "בלבד", "יחיד", "יחידה", "בודד", "בודדה", "לבדי"]);
const COUNT_CONTEXT = new Set(["אנחנו", "נהיה", "נגיע", "מגיעים", "יגיעו", "באים", "סהכ", "יהיו", "נבוא", "נהייה", "הגיעו", "כולנו"]);

const ATTEND_VERBS = new Set([
  "מגיע", "מגיעה", "מגיעים", "מגיעות", "נגיע", "אגיע", "נבוא", "אבוא", "באים", "באות", "בא", "באה",
  "נהיה", "אהיה", "נשתתף", "אשתתף", "יגיעו", "נשמח", "בשמחה", "כמובן", "בטח", "ברור",
]);
const NEG_VERBS = new Set([
  "נוכל", "אוכל", "נגיע", "אגיע", "מגיע", "מגיעה", "מגיעים", "מגיעות", "נבוא", "אבוא", "באים", "בא", "באה",
  "יכול", "יכולה", "יכולים", "יכולות", "נצליח", "אצליח", "נהיה", "אהיה", "יגיעו", "יוכלו", "מתאפשר", "יתאפשר",
  "נספיק", "אספיק", "נגיעה", "יתאפשר", "יכולה",
]);
const DECLINE_WORDS = new Set(["לצערי", "לצערנו", "נבצר", "לבטל", "תבטל", "תבטלו", "תבטלי", "מבטל", "מבטלת", "מבטלים", "ביטול", "מוותרים", "נאלצים", "נאלץ", "נאלצת"]);
const UNDECIDED_PHRASES = [
  "לא יודע", "לא יודעת", "לא יודעים", "לא בטוח", "לא בטוחה", "לא בטוחים", "עדיין לא", "עוד לא",
  "לא סגור", "לא סגורים", "לא סגורה", "מתלבט", "מתלבטת", "מתלבטים", "תלוי", "לא ידוע", "קשה לדעת",
];
const UNDECIDED_WEAK = new Set(["אולי", "נעדכן", "אעדכן", "נודיע", "אודיע", "נראה", "כנראה", "בהמשך", "בקרוב", "נחזור", "אחזור"]);
const CHANGE_WORDS = new Set(["תשנה", "תשנו", "תשני", "לשנות", "שנה", "שינוי", "עדכון", "לעדכן", "תעדכן", "תעדכנו", "תעדכני", "במקום", "טעיתי", "טעות", "תיקון", "לתקן", "תתקן", "תתקני", "תתקנו", "בעצם"]);
const DETAIL_WORDS = new Set(["איפה", "מתי", "כתובת", "הכתובת", "מיקום", "המיקום", "תאריך", "התאריך", "וייז", "ווייז", "waze", "מפה", "קישור", "לינק", "חניה", "שעה", "בשעה", "האולם", "אולם", "הגן"]);
const AFFIRM_WORDS = new Set(["כן", "yes", "נכון", "בדיוק", "מאשר", "מאשרת", "מאשרים", "אישור", "סגור", "מעולה", "אכן", "ok", "okay", "אוקיי", "אוקי", "בסדר", "יופי", "מאושר", "ודאי", "כמובן", "בטח", "ברור", "y"]);
const GREETING_WORDS = new Set(["תודה", "שלום", "היי", "הי", "הלו", "מזל", "מזלט", "אמן", "בהצלחה", "כיף", "מרגש", "מהמם", "מהממים", "איזה", "רבה", "יפה", "וואו", "טוב"]);

const PREFIXES = ["ו", "ה", "ל", "מ", "ש"];

/** Remove up to two Hebrew prefix letters; returns all candidate stems (most literal first). */
function stems(token: string): { stem: string; prefix: string }[] {
  const out = [{ stem: token, prefix: "" }];
  if (token.length >= 2 && PREFIXES.includes(token[0])) {
    out.push({ stem: token.slice(1), prefix: token[0] });
    if (token.length >= 3 && PREFIXES.includes(token[1])) out.push({ stem: token.slice(2), prefix: token.slice(0, 2) });
  }
  return out;
}

function numberValue(token: string): { value: number; prefix: string } | null {
  for (const { stem, prefix } of stems(token)) {
    if (/^\d{1,2}$/.test(stem)) return { value: parseInt(stem, 10), prefix };
    if (stem in NUMBER_WORDS) return { value: NUMBER_WORDS[stem], prefix };
  }
  return null;
}

function inSet(token: string, set: Set<string>): boolean {
  return stems(token).some(({ stem }) => set.has(stem));
}

export function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[֑-ׇ]/g, "") // niqqud / cantillation
    .replace(/[‎‏‪-‮]/g, "")
    .replace(/[״"׳']/g, "") // סה"כ → סהכ, מז"ט → מזט
    .replace(/(\+|פלוס)\s*(1|אחד|אחת|וואן|one)(?!\s*(ילד|תינוק|\d))/g, " פלוסוואן ")
    .replace(/([ולמהש])[-־](\d)/g, "$1$2") // ל-2 → ל2
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function interpretWithRules(raw: string): Interpretation {
  const text = normalizeText(raw.slice(0, 1000));
  const tokens = text ? text.split(" ") : [];
  const padded = ` ${text} `;
  const hasPhrase = (p: string) => padded.includes(` ${p} `);
  const anyPhrase = (ps: string[]) => ps.some((p) => padded.includes(` ${p} `) || padded.includes(` ו${p} `) || padded.includes(` ש${p} `));
  const consumed = new Array(tokens.length).fill(false);

  let adults: number | null = null;
  let children: number | null = null;
  let total: number | null = null;
  let childrenMentioned = false;
  let partner = false;
  const emojiYes = /👍|✅|👌/.test(raw);
  const emojiGreeting = /❤|🙏|🥰|😍|💕|🎉|🥳|💐/.test(raw);

  // ── Children ──────────────────────────────────────────────
  for (let i = 0; i < tokens.length; i++) {
    const isSing = inSet(tokens[i], CHILD_SINGULAR);
    const isPlur = inSet(tokens[i], CHILD_PLURAL);
    if (!isSing && !isPlur) continue;
    childrenMentioned = true;
    consumed[i] = true;
    const prev = i > 0 ? numberValue(tokens[i - 1]) : null;
    const next = i + 1 < tokens.length ? numberValue(tokens[i + 1]) : null;
    const negated = i > 0 && ["בלי", "ללא", "אין", "בלא"].includes(tokens[i - 1]);
    const negated2 = i > 1 && ["בלי", "ללא", "אין"].includes(tokens[i - 2]); // "אין לנו ילדים"
    if (negated || negated2) {
      children = 0;
      consumed[i - 1] = true;
      if (negated2) consumed[i - 2] = true;
    } else if (prev && !consumed[i - 1]) {
      children = (children ?? 0) + prev.value;
      consumed[i - 1] = true;
    } else if (next && (isSing ? next.value === 1 : true)) {
      children = (children ?? 0) + next.value;
      consumed[i + 1] = true;
    } else if (isSing) {
      children = (children ?? 0) + 1;
    }
  }

  // ── Adults ────────────────────────────────────────────────
  for (let i = 0; i < tokens.length; i++) {
    if (consumed[i]) continue;
    if (inSet(tokens[i], ADULT_WORDS)) {
      consumed[i] = true;
      const prev = i > 0 ? numberValue(tokens[i - 1]) : null;
      const next = i + 1 < tokens.length ? numberValue(tokens[i + 1]) : null;
      if (prev && !consumed[i - 1]) {
        adults = prev.value;
        consumed[i - 1] = true;
      } else if (next) {
        adults = next.value;
        consumed[i + 1] = true;
      }
    } else if (inSet(tokens[i], new Set(["זוג"]))) {
      consumed[i] = true;
      if (!(i + 1 < tokens.length && inSet(tokens[i + 1], CHILD_PLURAL))) adults = adults ?? 2;
    } else if (tokens[i] === "פלוסוואן" || inSet(tokens[i], PARTNER_WORDS)) {
      consumed[i] = true;
      partner = true;
    }
  }
  if (anyPhrase(PARTNER_PHRASES)) partner = true;
  if (partner && adults === null) adults = 2;

  const alone = tokens.some((t) => inSet(t, ALONE_WORDS)) || hasPhrase("רק אני");
  if (alone && adults === null) adults = 1;
  if (alone && !childrenMentioned) children = 0;
  // "אני והילדים" / "אני ו-2 ילדים" → one adult
  if (adults === null && childrenMentioned && !partner && /(^| )אני (עם )?[וה]{0,2}(\d+ |[א-ת]+ )?[וה]{0,2}(ילד|ילדה|ילדים|ילדות|תינוק|תינוקת)( |$)/.test(text) && !tokens.includes("אנחנו")) {
    adults = 1;
  }

  // ── Totals ────────────────────────────────────────────────
  const numIdx: { i: number; value: number; prefix: string }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (consumed[i]) continue;
    if (tokens[i] in COLLECTIVE) {
      total = COLLECTIVE[tokens[i]];
      consumed[i] = true;
      continue;
    }
    const n = numberValue(tokens[i]);
    if (n) numIdx.push({ i, ...n });
  }
  // "במקום 3" → the old value; "מ3 ל2" / "משלושה לשניים" → the new value is the ל-prefixed one
  const remaining = numIdx.filter((n) => {
    const prevTok = n.i > 0 ? tokens[n.i - 1] : "";
    return prevTok !== "במקום";
  });
  const fromTo = remaining.findIndex((n, k) => n.prefix.endsWith("מ") && remaining.slice(k + 1).some((m) => m.prefix.endsWith("ל")));
  let leftovers = remaining;
  if (fromTo >= 0) {
    const to = remaining.slice(fromTo + 1).find((m) => m.prefix.endsWith("ל"))!;
    total = to.value;
    leftovers = remaining.filter((n) => n !== remaining[fromTo] && n !== to);
  } else {
    // "4 אנשים"
    const ppl = remaining.find((n) => n.i + 1 < tokens.length && inSet(tokens[n.i + 1], PEOPLE_WORDS));
    if (ppl) {
      total = ppl.value;
      leftovers = remaining.filter((n) => n !== ppl);
    }
  }

  let bareNumber: number | null = null;
  let ambiguous = false;
  if (leftovers.length === 1) {
    const n = leftovers[0];
    const hasCountContext = tokens.some((t) => inSet(t, COUNT_CONTEXT)) || inSet(tokens[n.i + 1] ?? "", new Set(["מאיתנו", "מאתנו"]));
    if (total === null && (adults !== null || children !== null)) {
      // e.g. "אנחנו 4, 2 מבוגרים ו-2 ילדים" handled above; a stray number next to a breakdown is a total only with context
      if (hasCountContext) total = n.value;
      else ambiguous = true;
    } else if (total === null) {
      if (hasCountContext) total = n.value;
      else bareNumber = n.value;
    } else {
      ambiguous = true;
    }
  } else if (leftovers.length > 1) {
    ambiguous = true;
  }

  const hasNumbers = adults !== null || children !== null || total !== null || bareNumber !== null;

  // ── Intent ────────────────────────────────────────────────
  let intent: Intent;
  const first = tokens[0] ?? "";
  const negatedVerb = tokens.some((t, i) => (t === "לא" || t === "ולא" || t === "שלא") && i + 1 < tokens.length && (inSet(tokens[i + 1], NEG_VERBS) || (i + 2 < tokens.length && inSet(tokens[i + 2], NEG_VERBS) && tokens[i + 1].length <= 4)));
  const optOut =
    (tokens.length <= 3 && tokens.some((t) => ["stop", "unsubscribe", "הסר", "הסרה", "הסירו", "תסירו"].includes(t))) ||
    anyPhrase(["אל תשלחו", "לא לשלוח", "תפסיקו לשלוח", "תפסיק לשלוח", "להפסיק לשלוח", "לא רוצה לקבל", "לא רוצים לקבל", "די עם ההודעות", "תסירו אותי", "להסיר אותי", "תסיר אותי", "הסירו אותי"]) ||
    /(מהרשימה|מהתפוצה)/.test(text);

  if (optOut) intent = "opt_out";
  // Doubt ("לא בטוח שנוכל") is checked before a decline ("לא נוכל").
  else if (anyPhrase(UNDECIDED_PHRASES)) intent = "undecided";
  else if (negatedVerb || tokens.some((t) => inSet(t, DECLINE_WORDS))) intent = hasNumbers && !negatedVerb ? "change_request" : "not_attending";
  else if (tokens.some((t) => inSet(t, CHANGE_WORDS))) intent = "change_request";
  else if (!hasNumbers && tokens.some((t) => DETAIL_WORDS.has(t) || inSet(t, DETAIL_WORDS)) && (raw.includes("?") || tokens.length <= 6)) intent = "ask_details";
  else if (!hasNumbers && tokens.some((t) => UNDECIDED_WEAK.has(t) || inSet(t, UNDECIDED_WEAK))) intent = "undecided";
  else if (tokens.some((t) => inSet(t, ATTEND_VERBS)) || partner || alone) intent = hasNumbers ? "attending" : AFFIRM_WORDS.has(first) && tokens.length <= 2 ? "affirmative" : "attending";
  else if (hasNumbers) intent = "provide_numbers";
  else if ((AFFIRM_WORDS.has(first) && tokens.length <= 5) || (emojiYes && tokens.length <= 2)) intent = "affirmative";
  else if ((first === "לא" || first === "no" || first === "אין") && tokens.length <= 5) intent = "negative";
  else if (childrenMentioned) intent = "provide_numbers";
  else if ((tokens.length > 0 && tokens.length <= 8 && tokens.some((t) => GREETING_WORDS.has(t))) || (tokens.length === 0 && (emojiGreeting || emojiYes))) intent = emojiYes && tokens.length === 0 ? "affirmative" : "greeting_or_thanks";
  else intent = "other";

  // A declined/opt-out/undecided message carries no headcount.
  if (intent === "not_attending" || intent === "opt_out" || intent === "undecided") {
    adults = children = total = bareNumber = null;
    ambiguous = false;
  }
  if (intent === "other") ambiguous = true;

  return { intent, adults, children, total, bare_number: bareNumber, ambiguous };
}
