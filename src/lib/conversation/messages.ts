/**
 * All Hebrew copy sent to guests lives here, so wording can be reviewed in one place.
 * Plural/gender-neutral phrasing is used throughout.
 */
import { BUTTONS, type Reply, type WeddingContext, type GuestContext } from "./types";

export const RSVP_BUTTONS = [
  { id: BUTTONS.RSVP_YES, title: "מגיעים 🎉" },
  { id: BUTTONS.RSVP_NO, title: "לא נוכל להגיע" },
  { id: BUTTONS.RSVP_MAYBE, title: "עדיין לא יודעים" },
];
export const CONFIRM_BUTTONS = [
  { id: BUTTONS.CONFIRM_YES, title: "נכון, מאשרים ✅" },
  { id: BUTTONS.CONFIRM_EDIT, title: "צריך לתקן ✏️" },
];

export function people(adults: number, children: number): string {
  const a = adults === 1 ? "מבוגר אחד" : `${adults} מבוגרים`;
  if (children === 0) return a;
  // Hebrew typography: "ו" before a digit takes a hyphen ("ו-2 ילדים"), before a word it attaches ("וילד אחד").
  return children === 1 ? `${a} וילד אחד` : `${a} ו-${children} ילדים`;
}

function when(w: WeddingContext): string {
  return [w.dateText, w.time ? `בשעה ${w.time}` : ""].filter(Boolean).join(" ");
}

function where(w: WeddingContext): string {
  return [w.venueName, w.venueAddress].filter(Boolean).join(", ");
}

export const M = {
  invitationText(g: Pick<GuestContext, "firstName">, w: WeddingContext, custom: string): string {
    const lines = [
      `שלום ${g.firstName}! 💍`,
      `${w.couple} שמחים להזמין אותך לחתונה שלהם!`,
      when(w) && `📅 ${when(w)}`,
      where(w) && `📍 ${where(w)}`,
      custom,
      "נשמח לדעת אם תגיעו 🙏",
    ];
    return lines.filter(Boolean).join("\n");
  },

  reminderText(g: Pick<GuestContext, "firstName">, w: WeddingContext): string {
    return [
      `היי ${g.firstName} 😊`,
      `רק מזכירים – ${w.couple} מתחתנים${w.dateText ? ` ב${w.dateText}` : ""}!`,
      w.deadlineText ? `נשמח לאישור הגעה עד ${w.deadlineText}.` : "נשמח לאישור הגעה.",
      "תגיעו?",
    ].join("\n");
  },

  askRsvp(): Reply {
    return { kind: "buttons", text: "נשמח לדעת – תגיעו לחתונה?", buttons: RSVP_BUTTONS };
  },

  askAdults(first = true): Reply {
    return {
      kind: "text",
      text: first
        ? "איזה כיף! 🥳 כמה מבוגרים תגיעו, כולל אותך? (למשל: \"רק אני\" או \"אני ובן/בת הזוג\")"
        : "כמה מבוגרים יגיעו, כולל אותך? אפשר לכתוב מספר 🙂",
    };
  },

  askChildren(): Reply {
    return { kind: "text", text: "יגיעו גם ילדים? אם כן, כמה? (אם לא – כתבו \"בלי ילדים\")" };
  },

  askHowManyChildren(): Reply {
    return { kind: "text", text: "כמה ילדים יגיעו?" };
  },

  askBreakdown(total: number): Reply {
    return { kind: "text", text: `מעולה! מתוך ${total}, כמה מבוגרים? (השאר ייחשבו ילדים)` };
  },

  summary(adults: number, children: number): Reply {
    return {
      kind: "buttons",
      text: `לסיכום: ${people(adults, children)} – סה״כ ${adults + children}. נכון?`,
      buttons: CONFIRM_BUTTONS,
    };
  },

  confirmed(adults: number, children: number, w: WeddingContext): Reply {
    const details = [when(w) && `📅 ${when(w)}`, where(w) && `📍 ${where(w)}`, w.mapsLink && `🗺️ ${w.mapsLink}`]
      .filter(Boolean)
      .join("\n");
    return {
      kind: "text",
      text: `נרשם! ${people(adults, children)} – סה״כ ${adults + children} 💃🕺\nמחכים לראות אתכם!${details ? "\n" + details : ""}\nאם משהו משתנה – פשוט כתבו לנו כאן.`,
    };
  },

  alreadyConfirmed(adults: number, children: number): Reply {
    return { kind: "text", text: `אתם כבר רשומים: ${people(adults, children)} – סה״כ ${adults + children}. אם צריך לשנות – כתבו לנו 🙂` };
  },

  declined(): Reply {
    return { kind: "text", text: "חבל שלא תוכלו להגיע 😔 תודה שעדכנתם! אם משהו ישתנה – פשוט כתבו לנו כאן." };
  },

  undecided(w: WeddingContext): Reply {
    return {
      kind: "text",
      text: `אין בעיה 🙂 ${w.deadlineText ? `נשמח לתשובה עד ${w.deadlineText}. ` : ""}נזכיר לכם בהמשך, ואפשר לכתוב לנו כאן בכל רגע.`,
    };
  },

  startEdit(): Reply {
    return { kind: "text", text: "בשמחה, נעדכן ✏️ כמה מבוגרים יגיעו, כולל אותך?" };
  },

  sumMismatch(): Reply {
    return { kind: "text", text: "רגע, המספרים לא מסתדרים לי 🤔 כמה מבוגרים יגיעו (כולל אותך)?" };
  },

  needAdult(): Reply {
    return { kind: "text", text: "צריך לפחות מבוגר אחד 🙂 כמה מבוגרים יגיעו, כולל אותך?" };
  },

  overMax(maxAdults: number, maxChildren: number): Reply {
    return {
      kind: "text",
      text: `שימו לב, אפשר לאשר עד ${maxAdults} מבוגרים${maxChildren ? ` ו-${maxChildren} ילדים` : ""}. כמה מבוגרים יגיעו, כולל אותך? (אם יש צורך בשינוי – נעביר לזוג לבדיקה)`,
    };
  },

  tooMany(): Reply {
    return { kind: "text", text: "זה נשמע הרבה 😅 אפשר לבדוק שוב? כמה מבוגרים יגיעו, כולל אותך?" };
  },

  adultsOnly(): Reply {
    return { kind: "text", text: "שימו לב: האירוע מיועד למבוגרים בלבד 🙏" };
  },

  details(w: WeddingContext): Reply {
    const parts = [
      when(w) && `📅 ${when(w)}`,
      where(w) && `📍 ${where(w)}`,
      w.mapsLink && `🗺️ ניווט: ${w.mapsLink}`,
    ].filter(Boolean);
    return { kind: "text", text: parts.length ? parts.join("\n") : "פרטים נוספים יישלחו בקרוב 🙂" };
  },

  escalated(): Reply {
    return { kind: "text", text: "תודה! העברנו את ההודעה לזוג, ומישהו יחזור אליכם בהקדם 🙏" };
  },

  forwardedToCouple(): Reply {
    return { kind: "text", text: "תודה! העברנו לזוג 🙏" };
  },

  optedOut(): Reply {
    return { kind: "text", text: "הוסרתם מרשימת ההודעות. לא נשלח הודעות נוספות. מזל טוב ותודה! 💐" };
  },

  clarify(stageQuestion: Reply): Reply {
    const prefix = "לא הבנתי עד הסוף 🙈 ";
    return stageQuestion.kind === "text"
      ? { kind: "text", text: prefix + stageQuestion.text }
      : { ...stageQuestion, text: prefix + stageQuestion.text };
  },
};
