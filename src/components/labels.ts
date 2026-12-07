export const RSVP: Record<string, { label: string; color: "green" | "red" | "amber" | "gray" | "blue" }> = {
  PENDING: { label: "ממתין לתשובה", color: "gray" },
  CONFIRMED: { label: "מגיע/ה", color: "green" },
  DECLINED: { label: "לא מגיע/ה", color: "red" },
  UNDECIDED: { label: "לא בטוח/ה", color: "amber" },
};

export const INVITE: Record<string, { label: string; color: "green" | "red" | "amber" | "gray" | "blue" }> = {
  NOT_SENT: { label: "לא נשלחה", color: "gray" },
  QUEUED: { label: "בתור", color: "blue" },
  SENT: { label: "נשלחה", color: "blue" },
  DELIVERED: { label: "נמסרה", color: "green" },
  READ: { label: "נקראה", color: "green" },
  FAILED: { label: "נכשלה", color: "red" },
};

export const CONSENT: Record<string, { label: string; color: "green" | "red" | "amber" | "gray" }> = {
  UNKNOWN: { label: "אין הסכמה", color: "amber" },
  GRANTED: { label: "הסכמה", color: "green" },
  OPTED_OUT: { label: "הוסר/ה", color: "red" },
};

export const MSG_STATUS: Record<string, string> = {
  QUEUED: "🕓",
  SENT: "✓",
  DELIVERED: "✓✓",
  READ: "✓✓",
  FAILED: "⚠️",
  SKIPPED: "⛔",
  RECEIVED: "",
};

export const STAGE: Record<string, string> = {
  not_invited: "טרם הוזמן/ה",
  awaiting_rsvp: "ממתין לתשובה",
  awaiting_adults: "בשיחה: מספר מבוגרים",
  awaiting_children: "בשיחה: מספר ילדים",
  awaiting_breakdown: "בשיחה: חלוקת מבוגרים/ילדים",
  awaiting_confirmation: "ממתין לאישור סיכום",
  confirmed: "אישר/ה",
  declined: "סירב/ה",
  undecided: "לא החליט/ה",
  opted_out: "הוסר/ה",
};

export const SKIP_REASON: Record<string, string> = {
  opted_out: "לא נשלח – האורח/ת ביקש/ה הסרה",
  no_consent: "לא נשלח – אין הסכמה לקבלת הודעות",
  outside_24h_window: "לא נשלח – מחוץ לחלון 24 השעות",
  human_takeover: "לא נשלח – השיחה בטיפול ידני",
  no_guest: "לא נשלח",
  stale: "לא נשלח – ההודעה המתינה זמן רב מדי ואינה רלוונטית עוד",
  wedding_over: "לא נשלח – תאריך החתונה עבר",
  test_mode: "לא נשלח – מצב בדיקה (המספר אינו ברשימת הבדיקה)",
  created_in_simulator: "לא נשלח – נוצר במצב סימולציה",
};

export const STD: Record<string, { label: string; color: "green" | "red" | "amber" | "gray" }> = {
  PENDING: { label: "לא ענה/תה", color: "gray" },
  CONFIRMED: { label: "משתדלים להגיע", color: "green" },
  DECLINED: { label: "כנראה שלא", color: "red" },
  UNDECIDED: { label: "לא יודעים", color: "amber" },
};

export const CAMPAIGN_KIND: Record<string, { label: string; icon: string }> = {
  SAVE_THE_DATE: { label: "שמרו את התאריך", icon: "📅" },
  INVITATION: { label: "הזמנה רשמית", icon: "💌" },
  FINAL_CONFIRMATION: { label: "אישור הגעה סופי", icon: "✅" },
  REMINDER: { label: "תזכורת", icon: "🔔" },
};

export const RESPONSE_SOURCE: Record<string, string> = { web: "אתר", admin: "מנהל/ת", whatsapp: "וואטסאפ (בוט)" };

export const SKIP_OUTCOME: Record<string, string> = {
  "skipped:opted_out": "ביקש/ה הסרה",
  "skipped:no_consent": "אין הסכמה",
  "skipped:no_link": "אין קישור פעיל",
  "skipped:already_sent": "כבר נשלח",
};

/** Personal RSVP link for display/copy (base = APP_BASE_URL, the public address). */
export function guestLink(base: string, token: string | null | undefined): string | null {
  return token ? `${base.replace(/\/$/, "")}/rsvp/${token}` : null;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API needs a secure context; fall back to a temporary textarea.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function formatPhone(e164: string) {
  const m = /^\+972(5\d)(\d{3})(\d{4})$/.exec(e164);
  return m ? `0${m[1]}-${m[2]}-${m[3]}` : e164;
}

export function formatTime(d: string | Date) {
  return new Date(d).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
}
