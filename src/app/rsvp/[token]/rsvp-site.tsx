"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PublicGuest, PublicView } from "@/lib/rsvp/service";
import { countdownParts, msToNextTick } from "@/lib/rsvp/countdown";
import {
  ALLERGY_MAX,
  DIET_OPTIONS,
  PICKUP_MAX,
  QUESTION_TEXT,
  dietSummary,
  toggleDiet,
  extrasErrors,
  type DietChoice,
  type ExtrasField,
} from "@/lib/rsvp/questions";

type Mode = "guest" | "admin" | "preview";
type Status = "CONFIRMED" | "DECLINED" | "UNDECIDED";

// ── Hebrew wording helpers (kept local: no server libraries in the guest bundle) ──

function people(adults: number, children: number): string {
  const a = adults === 1 ? "מבוגר אחד" : `${adults} מבוגרים`;
  if (children === 0) return a;
  return children === 1 ? `${a} וילד אחד` : `${a} ו-${children} ילדים`;
}

function newSubmissionId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  c?.getRandomValues?.(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("") || String(Date.now()) + Math.random().toString(16).slice(2);
}

const range = (from: number, to: number) => (to < from ? [] : Array.from({ length: to - from + 1 }, (_, i) => from + i));

const CHOICES: Record<"RSVP" | "SAVE_THE_DATE", { value: Status; title: string; sub: string; icon: string }[]> = {
  RSVP: [
    { value: "CONFIRMED", title: "מגיעים", sub: "נשמח לחגוג איתכם", icon: "🥂" },
    { value: "DECLINED", title: "לא מגיעים", sub: "נחגוג איתכם ברוח", icon: "💌" },
    { value: "UNDECIDED", title: "עדיין לא בטוחים", sub: "נעדכן בהמשך", icon: "⏳" },
  ],
  SAVE_THE_DATE: [
    { value: "CONFIRMED", title: "נשתדל להגיע", sub: "שמרנו את התאריך", icon: "📅" },
    { value: "DECLINED", title: "כנראה שלא", sub: "נחגוג איתכם ברוח", icon: "💌" },
    { value: "UNDECIDED", title: "עדיין לא בטוחים", sub: "נעדכן בהמשך", icon: "⏳" },
  ],
};

// ── Small building blocks ──

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) {
      el.classList.add("is-visible");
      return;
    }
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add("is-visible"), io.unobserve(e.target))),
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

function Reveal({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useReveal<HTMLDivElement>();
  return (
    <div ref={ref} className={`rsvp-reveal ${className}`}>
      {children}
    </div>
  );
}

function Ornament({ className = "" }: { className?: string }) {
  return <div className={`rsvp-ornament mx-auto ${className}`} aria-hidden />;
}

function Icon({ name }: { name: "calendar" | "clock" | "pin" | "nav" | "check" | "heart" | "bus" }) {
  const paths: Record<string, ReactNode> = {
    calendar: <path d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />,
    clock: <path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />,
    pin: <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />,
    nav: <path d="m3 11 18-8-8 18-2-8-8-2Z" />,
    check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
    heart: <path d="M12 20s-7.5-4.6-9.2-9.4C1.6 7.1 3.9 4 7.2 4c2 0 3.4 1.1 4.8 2.8C13.4 5.1 14.8 4 16.8 4c3.3 0 5.6 3.1 4.4 6.6C19.5 15.4 12 20 12 20Z" />,
    bus: <path d="M6 17h12M6 17a2 2 0 1 0 4 0M14 17a2 2 0 1 0 4 0M5 5h14v10H5zM5 10h14" />,
  };
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}

/**
 * Live countdown. The target instant comes from the server (wedding date + time in Asia/Jerusalem);
 * the browser only subtracts its clock, so a refresh or a different device timezone gives the same
 * result. Ticks are aligned to whole seconds, and a tab coming back from the background (mobile
 * browsers pause timers) is re-synced immediately. Never shows negative values.
 */
function Countdown({ startsAt }: { startsAt: string }) {
  const target = useMemo(() => new Date(startsAt).getTime(), [startsAt]);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const n = Date.now();
      setNow(n);
      if (n < target) timer = setTimeout(tick, msToNextTick(target, n));
    };
    const resync = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        tick();
      }
    };
    tick();
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("pageshow", resync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resync);
      window.removeEventListener("pageshow", resync);
    };
  }, [target]);

  const p = now === null ? null : countdownParts(target, now);
  if (p?.started) {
    return (
      <p className="mt-6 font-display text-2xl text-[var(--primary)]" data-testid="countdown-done">
        היום הגדול הגיע! 🎉
      </p>
    );
  }
  const parts = [
    { key: "days", label: "ימים", value: p?.days },
    { key: "hours", label: "שעות", value: p?.hours },
    { key: "minutes", label: "דקות", value: p?.minutes },
    { key: "seconds", label: "שניות", value: p?.seconds },
  ];
  return (
    <div className="mt-6 flex justify-center gap-2 sm:gap-5" role="timer" aria-label="ספירה לאחור לחתונה" data-testid="countdown" data-target={startsAt}>
      {parts.map((x) => (
        <div key={x.key} className="w-[4.25rem] text-center sm:w-20">
          <div className="font-display text-3xl tabular-nums text-[var(--primary)] sm:text-4xl" style={{ direction: "ltr" }} data-testid={`countdown-${x.key}`}>
            {x.value === undefined ? "–" : String(x.value).padStart(2, "0")}
          </div>
          <div className="mt-1 text-xs tracking-widest text-[var(--ink-soft)]">{x.label}</div>
        </div>
      ))}
    </div>
  );
}

/** Predefined numeric options as large tap targets (radio group). */
function NumberChoice({ id, label, hint, options, value, onChange, error }: { id: string; label: string; hint?: string; options: number[]; value: number | null; onChange: (v: number) => void; error?: string }) {
  return (
    <fieldset className="mt-6">
      <legend className="font-semibold" id={`${id}-label`}>
        {label}
        {hint && <span className="ms-2 text-sm font-normal text-[var(--ink-soft)]">{hint}</span>}
      </legend>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="mt-3 flex flex-wrap gap-2" data-testid={`${id}-options`}>
        {options.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            onClick={() => onChange(n)}
            className="rsvp-choice rsvp-num"
            data-testid={`${id}-option-${n}`}
          >
            {n}
          </button>
        ))}
      </div>
      {error && <FieldError id={id} text={error} />}
    </fieldset>
  );
}

function FieldError({ id, text }: { id: string; text: string }) {
  return (
    <p role="alert" id={`${id}-error`} className="mt-2 text-sm font-semibold text-red-700" data-testid={`error-${id}`}>
      {text}
    </p>
  );
}

// ── Page ──

export function RsvpSite({ view, token, mode }: { view: PublicView; token: string; mode: Mode }) {
  const w = view.wedding;
  const vars = {
    "--bg": w.theme.background,
    "--surface": w.theme.surface,
    "--primary": w.theme.primary,
    "--accent": w.theme.accent,
  } as CSSProperties;
  const hasCover = !!w.coverImageUrl;
  const hasNav = !!(w.nav.waze || w.nav.google);
  const hasCalendar = !!(w.hasCalendar || w.googleCalendar);

  return (
    <main className="rsvp-shell min-h-screen overflow-x-hidden" style={vars}>
      {mode !== "guest" && (
        <div className="sticky top-0 z-20 bg-[var(--primary)] px-4 py-2 text-center text-sm text-white" data-testid="admin-banner">
          {mode === "preview" ? "תצוגה מקדימה למנהלים – אורח/ת לדוגמה, השליחה לא נשמרת" : "אתם צופים בעמוד של אורח/ת כמנהלים – שליחת הטופס תעדכן את התשובה שלו/ה"}
        </div>
      )}

      {/* 1. Names + main invitation image */}
      <header
        className="relative flex flex-col items-center px-6 pb-10 pt-16 text-center sm:pt-24"
        data-section="hero"
        data-testid="section-hero"
        style={
          hasCover
            ? { backgroundImage: `linear-gradient(to bottom, color-mix(in srgb, var(--bg) 25%, transparent), var(--bg) 92%), url("${w.coverImageUrl}")`, backgroundSize: "cover", backgroundPosition: "center top" }
            : { backgroundImage: "radial-gradient(ellipse at top, color-mix(in srgb, var(--accent) 16%, transparent), transparent 60%)" }
        }
      >
        <p className="rsvp-fade text-sm font-semibold uppercase tracking-[0.35em] rsvp-gold">{w.headline || (view.phase === "SAVE_THE_DATE" ? "שמרו את התאריך" : "מתחתנים")}</p>
        <h1 className="rsvp-fade rsvp-delay-1 mt-6 font-display text-5xl font-medium leading-tight text-[var(--primary)] sm:text-7xl" data-testid="couple">
          {w.brideName && w.groomName ? (
            <>
              <span className="block sm:inline">{w.brideName}</span>
              <span className="mx-4 block font-light rsvp-gold sm:inline">&</span>
              <span className="block sm:inline">{w.groomName}</span>
            </>
          ) : (
            w.couple
          )}
        </h1>
        <Ornament className="rsvp-fade rsvp-delay-2 mt-8" />
        <p className="rsvp-fade rsvp-delay-2 mt-7 font-display text-2xl text-[var(--primary)] sm:text-3xl" data-testid="greeting">
          {w.greeting}
        </p>
        {w.intro && <p className="rsvp-fade rsvp-delay-3 mx-auto mt-4 max-w-lg whitespace-pre-line text-lg leading-relaxed text-[var(--ink-soft)]">{w.intro}</p>}
        {w.invitationImageUrl && (
          <figure className="rsvp-fade rsvp-delay-3 rsvp-card mx-auto mt-9 w-full max-w-md overflow-hidden p-3" data-testid="invitation-image">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={w.invitationImageUrl} alt={`ההזמנה לחתונה של ${w.couple}`} className="w-full rounded-[1.25rem]" decoding="async" />
          </figure>
        )}
      </header>

      <div className="mx-auto max-w-2xl space-y-10 px-5 pb-20">
        {/* 2. Date + countdown */}
        {(w.dateText || w.startsAt) && (
          <section className="text-center" data-section="date" data-testid="section-date" aria-label="מועד החתונה">
            {w.dateText && (
              <p className="flex items-center justify-center gap-2 text-xl sm:text-2xl" data-testid="wedding-date">
                <span className="rsvp-gold">
                  <Icon name="calendar" />
                </span>
                {w.dateText}
              </p>
            )}
            {w.time && (
              <p className="mt-2 flex items-center justify-center gap-2 text-lg text-[var(--ink-soft)]" data-testid="wedding-time">
                <span className="rsvp-gold">
                  <Icon name="clock" />
                </span>
                קבלת פנים בשעה <span style={{ direction: "ltr", unicodeBidi: "embed" }}>{w.time}</span>
              </p>
            )}
            {w.showCountdown && w.startsAt && <Countdown startsAt={w.startsAt} />}
          </section>
        )}

        {/* 3. RSVP questionnaire */}
        <section id="rsvp" className="rsvp-card scroll-mt-16 p-6 sm:p-9" data-section="rsvp" data-testid="section-rsvp" aria-labelledby="rsvp-title">
          <RsvpForm view={view} token={token} mode={mode} />
        </section>

        {/* 4. Venue and arrival */}
        {(w.venueName || w.venueAddress || w.time) && (
          <Reveal>
            <section className="rsvp-card p-7 sm:p-9" data-section="venue" data-testid="section-venue" aria-labelledby="venue-title">
              <h2 id="venue-title" className="text-center font-display text-3xl text-[var(--primary)]">
                המקום והגעה
              </h2>
              <Ornament className="mt-4" />
              <dl className="mt-7 space-y-5 text-lg">
                {(w.venueName || w.venueAddress) && (
                  <div className="flex items-start gap-4">
                    <dt className="mt-0.5 rsvp-gold">
                      <Icon name="pin" />
                      <span className="sr-only">מקום</span>
                    </dt>
                    <dd>
                      {w.venueName && (
                        <div className="font-semibold" data-testid="venue-name">
                          {w.venueName}
                        </div>
                      )}
                      {w.venueAddress && <div className="text-[var(--ink-soft)]">{w.venueAddress}</div>}
                    </dd>
                  </div>
                )}
                {w.time && (
                  <div className="flex items-start gap-4">
                    <dt className="mt-0.5 rsvp-gold">
                      <Icon name="clock" />
                      <span className="sr-only">שעה</span>
                    </dt>
                    <dd>
                      קבלת פנים בשעה <span style={{ direction: "ltr", unicodeBidi: "embed" }}>{w.time}</span>
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          </Reveal>
        )}

        {/* 5. Navigation */}
        {hasNav && (
          <section className="grid gap-3 sm:grid-cols-2" data-section="nav" data-testid="section-nav" aria-label="ניווט למקום">
            {w.nav.waze && (
              <a className="rsvp-btn rsvp-btn-outline" href={w.nav.waze} target="_blank" rel="noopener noreferrer" data-testid="nav-waze">
                <Icon name="nav" /> ניווט ב-Waze
              </a>
            )}
            {w.nav.google && (
              <a className="rsvp-btn rsvp-btn-outline" href={w.nav.google} target="_blank" rel="noopener noreferrer" data-testid="nav-google">
                <Icon name="pin" /> Google Maps
              </a>
            )}
          </section>
        )}

        {/* 6. Add to calendar */}
        {hasCalendar && (
          <section className="grid gap-3 sm:grid-cols-2" data-section="calendar" data-testid="section-calendar" aria-label="הוספה ליומן">
            {w.hasCalendar && (
              <a className="rsvp-btn rsvp-btn-outline" href={`/rsvp/${token}/calendar`} data-testid="add-calendar">
                <Icon name="calendar" /> הוספה ליומן
              </a>
            )}
            {w.googleCalendar && (
              <a className="rsvp-btn rsvp-btn-outline" href={w.googleCalendar} target="_blank" rel="noopener noreferrer" data-testid="add-google-calendar">
                <Icon name="calendar" /> Google Calendar
              </a>
            )}
          </section>
        )}

        <footer className="pt-4 text-center">
          <Ornament />
          {w.footer && <p className="mx-auto mt-6 max-w-md whitespace-pre-line text-[var(--ink-soft)]">{w.footer}</p>}
          <p className="mt-6 font-display text-2xl text-[var(--primary)]">{w.couple}</p>
        </footer>
      </div>
    </main>
  );
}

type FormState = {
  status: Status | null;
  adults: number | null;
  children: number;
  diet: DietChoice[];
  veganMeals: number | null;
  vegetarianMeals: number | null;
  allergy: string;
  transport: boolean | null;
  pickup: string;
  message: string;
};

function fromGuest(g: PublicGuest): FormState {
  return {
    status: g.status === "PENDING" ? null : (g.status as Status),
    adults: g.status === "CONFIRMED" && g.adults ? g.adults : null,
    children: g.children ?? 0,
    diet: g.dietChoices,
    veganMeals: g.veganMeals,
    vegetarianMeals: g.vegetarianMeals,
    allergy: g.allergyDetails ?? "",
    transport: g.needsTransport,
    pickup: g.transportPickup ?? "",
    message: g.message,
  };
}

function RsvpForm({ view, token, mode }: { view: PublicView; token: string; mode: Mode }) {
  const w = view.wedding;
  const std = view.phase === "SAVE_THE_DATE";
  const [guest, setGuest] = useState<PublicGuest>(view.guest);
  const answered = guest.status !== "PENDING";
  const [editing, setEditing] = useState(!answered);
  const [justSaved, setJustSaved] = useState(false);
  const [f, setF] = useState<FormState>(() => fromGuest(view.guest));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ExtrasField | "adults", string>>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submissionId = useRef(newSubmissionId());

  const set = (patch: Partial<FormState>) => {
    setF((s) => ({ ...s, ...patch }));
    setFieldErrors({});
    setError("");
  };

  const limit = guest.limit;
  const kids = w.childrenInvited ? f.children : 0;
  const total = (f.adults ?? 0) + kids;
  const attending = f.status === "CONFIRMED";
  const finalAnswer = attending && !std;
  const cfg = { askDietary: w.askDietary, dietaryRequired: w.dietaryRequired, askTransport: w.askTransport, transportRequired: w.transportRequired };
  const mealOptions = range(1, Math.max(1, total));

  const closedText = useMemo(() => {
    if (view.closed === "disabled") return "אישורי ההגעה סגורים כרגע.";
    if (view.closed === "over") return "האירוע כבר התקיים – תודה שחגגתם איתנו!";
    if (view.closed === "deadline") return "המועד האחרון לאישור הגעה עבר. לשינויים אפשר לפנות לזוג.";
    return "";
  }, [view.closed]);

  function chooseAdults(n: number) {
    // Keep the party within the invitation's capacity.
    const children = Math.min(f.children, Math.max(0, limit - n));
    const t = n + (w.childrenInvited ? children : 0);
    set({
      adults: n,
      children,
      veganMeals: f.veganMeals && f.veganMeals > t ? t : f.veganMeals,
      vegetarianMeals: f.vegetarianMeals && f.vegetarianMeals > t ? t : f.vegetarianMeals,
    });
  }
  function chooseChildren(n: number) {
    const t = (f.adults ?? 0) + n;
    set({ children: n, veganMeals: f.veganMeals && f.veganMeals > t ? t : f.veganMeals, vegetarianMeals: f.vegetarianMeals && f.vegetarianMeals > t ? t : f.vegetarianMeals });
  }
  function chooseDiet(v: DietChoice) {
    const diet = toggleDiet(f.diet, v);
    // With one guest there is nothing to count: one meal.
    const single = total === 1 ? 1 : null;
    set({
      diet,
      veganMeals: diet.includes("vegan") ? (f.veganMeals ?? single) : null,
      vegetarianMeals: diet.includes("vegetarian") ? (f.vegetarianMeals ?? single) : null,
    });
  }

  function focusField(field: string) {
    const el = document.querySelector<HTMLElement>(`[data-field="${field}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.status) {
      setError("נא לבחור אם תגיעו");
      return;
    }
    if (attending && !std && f.adults === null) {
      setFieldErrors({ adults: "נא לבחור כמה מבוגרים יגיעו" });
      focusField("adults");
      return;
    }
    if (finalAnswer) {
      const errs = extrasErrors(
        { dietChoices: f.diet, veganMeals: f.veganMeals, vegetarianMeals: f.vegetarianMeals, allergyDetails: f.allergy, needsTransport: f.transport, transportPickup: f.pickup },
        cfg,
        total,
      );
      const first = Object.keys(errs)[0];
      if (first) {
        setFieldErrors(errs);
        focusField(first);
        return;
      }
    }
    setError("");
    const body = {
      status: f.status,
      adults: attending ? f.adults : null,
      children: attending ? kids : null,
      message: w.askNotes ? f.message : null,
      ...(finalAnswer
        ? {
            dietChoices: w.askDietary ? f.diet : [],
            veganMeals: f.diet.includes("vegan") ? f.veganMeals : null,
            vegetarianMeals: f.diet.includes("vegetarian") ? f.vegetarianMeals : null,
            allergyDetails: f.diet.includes("allergy") ? f.allergy : null,
            needsTransport: w.askTransport ? f.transport : null,
            transportPickup: f.transport ? f.pickup : null,
          }
        : {}),
      submissionId: submissionId.current,
    };
    if (mode === "preview") {
      const none = !finalAnswer;
      setGuest({
        ...guest,
        status: f.status,
        adults: attending ? f.adults : f.status === "DECLINED" ? 0 : null,
        children: attending ? kids : f.status === "DECLINED" ? 0 : null,
        message: f.message,
        dietChoices: none ? [] : f.diet,
        veganMeals: none ? null : (body.veganMeals ?? null),
        vegetarianMeals: none ? null : (body.vegetarianMeals ?? null),
        allergyDetails: none ? null : (body.allergyDetails ?? null),
        needsTransport: none ? null : (body.needsTransport ?? null),
        transportPickup: none ? null : (body.transportPickup ?? null),
      });
      setEditing(false);
      setJustSaved(true);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/rsvp/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => ({}))) as { error?: string; guest?: PublicGuest };
      if (!res.ok || !data.guest) {
        setError(data.error ?? "משהו השתבש. נסו שוב בעוד רגע.");
        return;
      }
      setGuest(data.guest);
      submissionId.current = newSubmissionId(); // the next change is a new submission
      setEditing(false);
      setJustSaved(true);
      document.getElementById("rsvp")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch {
      setError("אין חיבור לרשת. בדקו את החיבור ונסו שוב – התשובה שלכם עוד לא נשמרה.");
    } finally {
      setBusy(false);
    }
  }

  // Closed and nothing to change: show the current answer (if any) and the reason.
  if (view.closed && !(answered && !editing && !justSaved)) {
    return (
      <div className="text-center" data-testid="closed-message">
        <h2 id="rsvp-title" className="font-display text-3xl text-[var(--primary)]">
          {std ? "שמרו את התאריך" : "אישור הגעה"}
        </h2>
        <Ornament className="mt-4" />
        {answered && <AnswerSummary guest={guest} std={std} />}
        <p className="mt-6 text-lg text-[var(--ink-soft)]">{closedText}</p>
      </div>
    );
  }

  if (!editing) {
    const status = guest.status;
    const title =
      status === "CONFIRMED" ? (std ? "תודה! שמחים לשמוע 💛" : "תודה! נרשמתם 🎉") : status === "DECLINED" ? "תודה שעדכנתם" : "קיבלנו, תודה!";
    const text =
      status === "CONFIRMED"
        ? std
          ? "ההזמנה הרשמית תגיע בהמשך."
          : w.thankYouAttending || "מחכים לחגוג איתכם!"
        : status === "DECLINED"
          ? w.thankYouDeclined || "חבל שלא תוכלו להגיע – נשמח לחגוג איתכם בהזדמנות אחרת 💛"
          : w.deadlineText && !std
            ? `נשמח לתשובה סופית עד ${w.deadlineText}.`
            : "נשמח לעדכון כשתדעו.";
    return (
      <div className="text-center" data-testid="confirmation">
        <div className="rsvp-fade mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[var(--accent)] rsvp-gold">
          <Icon name={status === "DECLINED" ? "heart" : "check"} />
        </div>
        <h2 id="rsvp-title" className="rsvp-fade rsvp-delay-1 mt-5 font-display text-3xl text-[var(--primary)]" data-testid="confirmation-title">
          {title}
        </h2>
        <AnswerSummary guest={guest} std={std} />
        <p className="rsvp-fade rsvp-delay-2 mx-auto mt-4 max-w-md whitespace-pre-line text-lg text-[var(--ink-soft)]">{text}</p>
        {view.closed ? (
          <p className="mt-6 text-sm text-[var(--ink-soft)]">{closedText}</p>
        ) : (
          <>
            <button
              type="button"
              className="rsvp-btn rsvp-btn-outline mt-7"
              onClick={() => {
                setF(fromGuest(guest));
                setFieldErrors({});
                setEditing(true);
                setJustSaved(false);
              }}
              data-testid="edit-answer"
            >
              עדכון התשובה
            </button>
            {w.deadlineText && !std && <p className="mt-3 text-sm text-[var(--ink-soft)]">אפשר לעדכן עד {w.deadlineText}</p>}
          </>
        )}
      </div>
    );
  }

  const choices = CHOICES[view.phase];
  const childOptions = range(0, Math.max(0, limit - (f.adults ?? 1)));
  return (
    <form onSubmit={submit} noValidate data-testid="rsvp-form">
      <h2 id="rsvp-title" className="text-center font-display text-3xl text-[var(--primary)]">
        {std ? "תוכלו להגיע?" : "אישור הגעה"}
      </h2>
      <Ornament className="mt-4" />
      <p className="mt-5 text-center text-[var(--ink-soft)]">
        {std ? "זו עדיין לא ההזמנה הרשמית – רק נשמח לדעת אם לשמור לכם מקום." : w.deadlineText ? `נשמח לתשובתכם עד ${w.deadlineText}` : "נשמח לדעת אם תגיעו"}
      </p>

      <div role="radiogroup" aria-label="האם תגיעו?" className="mt-7 grid gap-3 sm:grid-cols-3">
        {choices.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={f.status === c.value}
            onClick={() => set({ status: c.value, ...(c.value === "CONFIRMED" && f.adults === null ? { adults: 1 } : {}) })}
            className="rsvp-choice px-4 py-4 text-center"
            data-testid={`choice-${c.value}`}
          >
            <div className="text-2xl" aria-hidden>
              {c.icon}
            </div>
            <div className="mt-1 font-semibold">{c.title}</div>
            <div className="text-sm text-[var(--ink-soft)]">{c.sub}</div>
          </button>
        ))}
      </div>

      {attending && (
        <div className="rsvp-fade" data-testid="attending-questions">
          <div data-field="adults">
            <NumberChoice
              id="adults"
              label="כמה מבוגרים?"
              hint={std ? "הערכה בלבד" : "כולל אותך"}
              options={range(1, limit)}
              value={f.adults}
              onChange={chooseAdults}
              error={fieldErrors.adults}
            />
          </div>
          {w.childrenInvited && limit > 1 && (
            <NumberChoice id="children" label="כמה ילדים?" options={childOptions} value={f.adults === null ? null : f.children} onChange={chooseChildren} />
          )}
          <div className="mt-5 flex items-center justify-between rounded-2xl bg-[color-mix(in_srgb,var(--accent)_12%,white)] px-5 py-3">
            <span>סה״כ מגיעים</span>
            <span className="font-display text-2xl text-[var(--primary)]" aria-live="polite" data-testid="total">
              {total}
            </span>
          </div>
          <p className="mt-2 text-center text-sm text-[var(--ink-soft)]" data-testid="limit-note">
            ההזמנה היא עבור עד {limit} {limit === 1 ? "אורח" : "אורחים"}
            {!w.childrenInvited && " · האירוע מיועד למבוגרים בלבד"}
          </p>

          {!std && w.askDietary && (
            <fieldset className="mt-8" data-field="diet" data-testid="diet-question">
              <legend className="font-semibold">
                {QUESTION_TEXT.diet}
                <span className="mt-0.5 block text-sm font-normal text-[var(--ink-soft)]">{w.dietaryRequired ? "אפשר לבחור כמה" : "לא חובה · אפשר לבחור כמה"}</span>
              </legend>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {DIET_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="checkbox"
                    aria-checked={f.diet.includes(o.value)}
                    onClick={() => chooseDiet(o.value)}
                    className="rsvp-choice rsvp-check px-3 py-3 text-center text-[0.95rem]"
                    data-testid={`diet-${o.value}`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              {fieldErrors.diet && <FieldError id="diet" text={fieldErrors.diet} />}

              {f.diet.includes("vegan") && total > 1 && (
                <div data-field="veganMeals">
                  <NumberChoice id="vegan-meals" label={QUESTION_TEXT.veganMeals} options={mealOptions} value={f.veganMeals} onChange={(n) => set({ veganMeals: n })} error={fieldErrors.veganMeals} />
                </div>
              )}
              {f.diet.includes("vegetarian") && total > 1 && (
                <div data-field="vegetarianMeals">
                  <NumberChoice
                    id="vegetarian-meals"
                    label={QUESTION_TEXT.vegetarianMeals}
                    options={mealOptions}
                    value={f.vegetarianMeals}
                    onChange={(n) => set({ vegetarianMeals: n })}
                    error={fieldErrors.vegetarianMeals}
                  />
                </div>
              )}
              {f.diet.includes("allergy") && (
                <label className="mt-5 block" data-field="allergy">
                  <span className="mb-1.5 block font-semibold">
                    {QUESTION_TEXT.allergy} <span className="text-red-700">*</span>
                  </span>
                  <input
                    className="rsvp-input"
                    maxLength={ALLERGY_MAX}
                    value={f.allergy}
                    onChange={(e) => set({ allergy: e.target.value })}
                    required
                    aria-required="true"
                    aria-invalid={!!fieldErrors.allergy}
                    aria-describedby={fieldErrors.allergy ? "allergy-error" : undefined}
                    placeholder="למשל: בוטנים, שומשום"
                    data-testid="allergy-details"
                  />
                  {fieldErrors.allergy && <FieldError id="allergy" text={fieldErrors.allergy} />}
                </label>
              )}
            </fieldset>
          )}

          {!std && w.askTransport && (
            <fieldset className="mt-8" data-field="transport" data-testid="transport-question">
              <legend className="font-semibold">
                {QUESTION_TEXT.transport}
                {!w.transportRequired && <span className="ms-2 text-sm font-normal text-[var(--ink-soft)]">(לא חובה)</span>}
              </legend>
              <div role="radiogroup" aria-label={QUESTION_TEXT.transport} className="mt-3 grid grid-cols-2 gap-2">
                {[
                  { v: true, label: "כן", id: "yes" },
                  { v: false, label: "לא", id: "no" },
                ].map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    role="radio"
                    aria-checked={f.transport === o.v}
                    onClick={() => set({ transport: o.v })}
                    className="rsvp-choice px-3 py-3 text-center font-semibold"
                    data-testid={`transport-${o.id}`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              {fieldErrors.transport && <FieldError id="transport" text={fieldErrors.transport} />}
              {f.transport === true && (
                <label className="mt-5 block" data-field="pickup">
                  <span className="mb-1.5 block font-semibold">
                    {QUESTION_TEXT.pickup} <span className="text-red-700">*</span>
                  </span>
                  <input
                    className="rsvp-input"
                    maxLength={PICKUP_MAX}
                    value={f.pickup}
                    onChange={(e) => set({ pickup: e.target.value })}
                    required
                    aria-required="true"
                    aria-invalid={!!fieldErrors.pickup}
                    aria-describedby={fieldErrors.pickup ? "pickup-error" : undefined}
                    placeholder="עיר / נקודת איסוף"
                    data-testid="transport-pickup"
                  />
                  {fieldErrors.pickup && <FieldError id="pickup" text={fieldErrors.pickup} />}
                </label>
              )}
            </fieldset>
          )}
        </div>
      )}

      {f.status && w.askNotes && (
        <label className="mt-7 block">
          <span className="mb-1.5 block font-semibold">{f.status === "DECLINED" ? "רוצים להשאיר ברכה? (לא חובה)" : "הערות ובקשות מיוחדות (לא חובה)"}</span>
          <textarea className="rsvp-input" rows={3} maxLength={1000} value={f.message} onChange={(e) => set({ message: e.target.value })} data-testid="message" />
        </label>
      )}

      {error && (
        <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-center text-red-800" data-testid="rsvp-error">
          {error}
        </p>
      )}

      <div className="mt-7 flex flex-col items-center gap-3">
        <button type="submit" className="rsvp-btn rsvp-btn-primary w-full max-w-xs py-4 text-lg" disabled={!f.status || busy} data-testid="submit">
          {busy ? "שולחים…" : answered ? "עדכון התשובה" : "שליחה"}
        </button>
        {answered && (
          <button type="button" className="text-sm text-[var(--ink-soft)] underline" onClick={() => setEditing(false)}>
            ביטול
          </button>
        )}
      </div>
    </form>
  );
}

function AnswerSummary({ guest, std }: { guest: PublicGuest; std: boolean }) {
  if (guest.status === "PENDING") return null;
  const label =
    guest.status === "CONFIRMED"
      ? guest.adults !== null
        ? `${std ? "מתכננים להגיע" : "מגיעים"}: ${people(guest.adults, guest.children ?? 0)} · סה״כ ${guest.adults + (guest.children ?? 0)}`
        : "מתכננים להגיע"
      : guest.status === "DECLINED"
        ? "לא מגיעים"
        : "עדיין לא בטוחים";
  const diet = guest.status === "CONFIRMED" && !std ? dietSummary(guest) : "";
  return (
    <div className="mt-4 space-y-1" data-testid="answer-summary">
      <p className="text-lg font-semibold">{label}</p>
      {diet && (
        <p className="text-sm text-[var(--ink-soft)]" data-testid="summary-diet">
          אוכל: {diet}
        </p>
      )}
      {guest.status === "CONFIRMED" && !std && guest.needsTransport !== null && (
        <p className="text-sm text-[var(--ink-soft)]" data-testid="summary-transport">
          {guest.needsTransport ? `הסעה: כן, מ${guest.transportPickup}` : "הסעה: לא צריכים"}
        </p>
      )}
    </div>
  );
}
