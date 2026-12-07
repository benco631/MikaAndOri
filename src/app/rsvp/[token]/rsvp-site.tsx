"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PublicGuest, PublicView } from "@/lib/rsvp/service";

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

const CHOICES: Record<"RSVP" | "SAVE_THE_DATE", { value: Status; title: string; sub: string; icon: string }[]> = {
  RSVP: [
    { value: "CONFIRMED", title: "מגיעים", sub: "נשמח לחגוג איתכם", icon: "🥂" },
    { value: "DECLINED", title: "לא נוכל להגיע", sub: "נחגוג איתכם ברוח", icon: "💌" },
    { value: "UNDECIDED", title: "עדיין לא יודעים", sub: "נעדכן בהמשך", icon: "⏳" },
  ],
  SAVE_THE_DATE: [
    { value: "CONFIRMED", title: "נשתדל להגיע", sub: "שמרנו את התאריך", icon: "📅" },
    { value: "DECLINED", title: "כנראה שלא", sub: "נחגוג איתכם ברוח", icon: "💌" },
    { value: "UNDECIDED", title: "עוד לא יודעים", sub: "נעדכן בהמשך", icon: "⏳" },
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

function Icon({ name }: { name: "calendar" | "clock" | "pin" | "nav" | "check" | "heart" }) {
  const paths: Record<string, ReactNode> = {
    calendar: <path d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />,
    clock: <path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />,
    pin: <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />,
    nav: <path d="m3 11 18-8-8 18-2-8-8-2Z" />,
    check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
    heart: <path d="M12 20s-7.5-4.6-9.2-9.4C1.6 7.1 3.9 4 7.2 4c2 0 3.4 1.1 4.8 2.8C13.4 5.1 14.8 4 16.8 4c3.3 0 5.6 3.1 4.4 6.6C19.5 15.4 12 20 12 20Z" />,
  };
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}

function Countdown({ startsAt }: { startsAt: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const target = new Date(startsAt).getTime();
  if (now !== null && now >= target) return null;
  const diff = now === null ? null : target - now;
  const parts = [
    { label: "ימים", value: diff === null ? null : Math.floor(diff / 86_400_000) },
    { label: "שעות", value: diff === null ? null : Math.floor(diff / 3_600_000) % 24 },
    { label: "דקות", value: diff === null ? null : Math.floor(diff / 60_000) % 60 },
    { label: "שניות", value: diff === null ? null : Math.floor(diff / 1000) % 60 },
  ];
  return (
    <div className="mt-10 flex justify-center gap-3 sm:gap-5" aria-label="ספירה לאחור לחתונה" data-testid="countdown">
      {parts.map((p) => (
        <div key={p.label} className="w-16 text-center sm:w-20">
          <div className="font-display text-3xl tabular-nums text-[var(--primary)] sm:text-4xl" style={{ direction: "ltr" }}>
            {p.value === null ? "–" : String(p.value).padStart(2, "0")}
          </div>
          <div className="mt-1 text-xs tracking-widest text-[var(--ink-soft)]">{p.label}</div>
        </div>
      ))}
    </div>
  );
}

function Counter({
  id,
  label,
  hint,
  value,
  min,
  max,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const [pop, setPop] = useState(0);
  const change = (v: number) => {
    onChange(v);
    setPop((p) => p + 1);
  };
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <div className="font-semibold" id={`${id}-label`}>
          {label}
        </div>
        {hint && <div className="text-sm text-[var(--ink-soft)]">{hint}</div>}
      </div>
      <div className="flex items-center gap-3" role="group" aria-labelledby={`${id}-label`}>
        <button type="button" className="rsvp-counter-btn" onClick={() => change(value + 1)} disabled={value >= max} aria-label={`הוספת ${label}`} data-testid={`${id}-plus`}>
          +
        </button>
        <output key={pop} className="rsvp-pop w-8 text-center font-display text-3xl tabular-nums" aria-live="polite" data-testid={`${id}-value`}>
          {value}
        </output>
        <button type="button" className="rsvp-counter-btn" onClick={() => change(value - 1)} disabled={value <= min} aria-label={`הפחתת ${label}`} data-testid={`${id}-minus`}>
          −
        </button>
      </div>
    </div>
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

  return (
    <main className="rsvp-shell min-h-screen overflow-x-hidden" style={vars}>
      {mode !== "guest" && (
        <div className="sticky top-0 z-20 bg-[var(--primary)] px-4 py-2 text-center text-sm text-white" data-testid="admin-banner">
          {mode === "preview" ? "תצוגה מקדימה למנהלים – אורח/ת לדוגמה, השליחה לא נשמרת" : "אתם צופים בעמוד של אורח/ת כמנהלים – שליחת הטופס תעדכן את התשובה שלו/ה"}
        </div>
      )}

      {/* Hero */}
      <header
        className="relative flex min-h-[88svh] flex-col items-center justify-center px-6 pb-16 pt-20 text-center"
        style={
          hasCover
            ? { backgroundImage: `linear-gradient(to bottom, color-mix(in srgb, var(--bg) 25%, transparent), var(--bg) 92%), url("${w.coverImageUrl}")`, backgroundSize: "cover", backgroundPosition: "center" }
            : { backgroundImage: "radial-gradient(ellipse at top, color-mix(in srgb, var(--accent) 16%, transparent), transparent 60%), radial-gradient(ellipse at bottom, color-mix(in srgb, var(--primary) 10%, transparent), transparent 55%)" }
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
        {(w.dateText || w.venueName) && (
          <div className="rsvp-fade rsvp-delay-2 mt-7 space-y-1 text-lg sm:text-xl">
            {w.dateText && (
              <p data-testid="wedding-date">
                {w.dateText}
                {w.time && <span className="text-[var(--ink-soft)]"> · {w.time}</span>}
              </p>
            )}
            {w.venueName && <p className="text-[var(--ink-soft)]">{w.venueName}</p>}
          </div>
        )}
        {w.showCountdown && w.startsAt && <Countdown startsAt={w.startsAt} />}
        <a href="#rsvp" className="rsvp-fade rsvp-delay-3 rsvp-btn rsvp-btn-primary mt-10 px-8">
          {view.phase === "SAVE_THE_DATE" ? "לעדכון" : "לאישור הגעה"}
        </a>
      </header>

      <div className="mx-auto max-w-2xl space-y-14 px-5 pb-20">
        {/* Personal greeting */}
        <Reveal className="text-center">
          <p className="font-display text-3xl text-[var(--primary)] sm:text-4xl" data-testid="greeting">
            {w.greeting}
          </p>
          {w.intro && <p className="mx-auto mt-4 max-w-lg whitespace-pre-line text-lg leading-relaxed text-[var(--ink-soft)]">{w.intro}</p>}
        </Reveal>

        {w.invitationImageUrl && (
          <Reveal>
            <figure className="rsvp-card mx-auto max-w-md overflow-hidden p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.invitationImageUrl} alt={`ההזמנה לחתונה של ${w.couple}`} className="w-full rounded-[1.25rem]" loading="lazy" decoding="async" />
            </figure>
          </Reveal>
        )}

        {/* Details */}
        <Reveal>
          <section className="rsvp-card p-7 sm:p-9" aria-labelledby="details-title">
            <h2 id="details-title" className="text-center font-display text-3xl text-[var(--primary)]">
              פרטי האירוע
            </h2>
            <Ornament className="mt-4" />
            <dl className="mt-7 space-y-5 text-lg">
              {w.dateText && (
                <div className="flex items-start gap-4">
                  <dt className="mt-0.5 rsvp-gold">
                    <Icon name="calendar" />
                    <span className="sr-only">תאריך</span>
                  </dt>
                  <dd>{w.dateText}</dd>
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
              {(w.venueName || w.venueAddress) && (
                <div className="flex items-start gap-4">
                  <dt className="mt-0.5 rsvp-gold">
                    <Icon name="pin" />
                    <span className="sr-only">מקום</span>
                  </dt>
                  <dd>
                    {w.venueName && <div className="font-semibold">{w.venueName}</div>}
                    {w.venueAddress && <div className="text-[var(--ink-soft)]">{w.venueAddress}</div>}
                  </dd>
                </div>
              )}
            </dl>
            {(w.nav.waze || w.nav.google) && (
              <div className="mt-8 grid gap-3 sm:grid-cols-2">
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
              </div>
            )}
            <CalendarButtons view={view} token={token} />
          </section>
        </Reveal>

        {/* RSVP */}
        <Reveal>
          <section id="rsvp" className="rsvp-card scroll-mt-16 p-7 sm:p-9" aria-labelledby="rsvp-title">
            <RsvpForm view={view} token={token} mode={mode} />
          </section>
        </Reveal>

        <footer className="pt-4 text-center">
          <Ornament />
          {w.footer && <p className="mx-auto mt-6 max-w-md whitespace-pre-line text-[var(--ink-soft)]">{w.footer}</p>}
          <p className="mt-6 font-display text-2xl text-[var(--primary)]">{w.couple}</p>
        </footer>
      </div>
    </main>
  );
}

function CalendarButtons({ view, token }: { view: PublicView; token: string }) {
  const w = view.wedding;
  if (!w.hasCalendar && !w.googleCalendar) return null;
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {w.hasCalendar && (
        <a className="rsvp-btn rsvp-btn-outline" href={`/rsvp/${token}/calendar`} data-testid="add-calendar">
          <Icon name="calendar" /> הוספה ליומן
        </a>
      )}
      {w.googleCalendar && (
        <a className="rsvp-btn rsvp-btn-outline" href={w.googleCalendar} target="_blank" rel="noopener noreferrer">
          <Icon name="calendar" /> Google Calendar
        </a>
      )}
    </div>
  );
}

function RsvpForm({ view, token, mode }: { view: PublicView; token: string; mode: Mode }) {
  const w = view.wedding;
  const std = view.phase === "SAVE_THE_DATE";
  const [guest, setGuest] = useState<PublicGuest>(view.guest);
  const answered = guest.status !== "PENDING";
  const [editing, setEditing] = useState(!answered);
  const [justSaved, setJustSaved] = useState(false);
  const [status, setStatus] = useState<Status | null>(answered ? (guest.status as Status) : null);
  const [adults, setAdults] = useState(Math.max(1, guest.adults ?? 1));
  const [children, setChildren] = useState(guest.children ?? 0);
  const [dietary, setDietary] = useState(guest.dietary);
  const [message, setMessage] = useState(guest.message);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submissionId = useRef(newSubmissionId());

  const limit = guest.limit;
  const total = adults + (w.childrenInvited ? children : 0);
  const closedText = useMemo(() => {
    if (view.closed === "disabled") return "אישורי ההגעה סגורים כרגע.";
    if (view.closed === "over") return "האירוע כבר התקיים – תודה שחגגתם איתנו!";
    if (view.closed === "deadline") return "המועד האחרון לאישור הגעה עבר. לשינויים אפשר לפנות לזוג.";
    return "";
  }, [view.closed]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!status) {
      setError("נא לבחור אם תגיעו");
      return;
    }
    setError("");
    if (mode === "preview") {
      setGuest({ ...guest, status, adults: status === "CONFIRMED" ? adults : status === "DECLINED" ? 0 : null, children: status === "CONFIRMED" ? (w.childrenInvited ? children : 0) : status === "DECLINED" ? 0 : null, dietary, message });
      setEditing(false);
      setJustSaved(true);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/rsvp/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          adults: status === "CONFIRMED" ? adults : null,
          children: status === "CONFIRMED" ? (w.childrenInvited ? children : 0) : null,
          dietary: w.askDietary && status === "CONFIRMED" ? dietary : null,
          message: w.askNotes ? message : null,
          submissionId: submissionId.current,
        }),
      });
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
                setStatus(guest.status === "PENDING" ? null : (guest.status as Status));
                setAdults(Math.max(1, guest.adults ?? 1));
                setChildren(guest.children ?? 0);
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
  return (
    <form onSubmit={submit} noValidate>
      <h2 id="rsvp-title" className="text-center font-display text-3xl text-[var(--primary)]">
        {std ? "תוכלו להגיע?" : "אישור הגעה"}
      </h2>
      <Ornament className="mt-4" />
      <p className="mt-5 text-center text-[var(--ink-soft)]">
        {std
          ? "זו עדיין לא ההזמנה הרשמית – רק נשמח לדעת אם לשמור לכם מקום."
          : w.deadlineText
            ? `נשמח לתשובתכם עד ${w.deadlineText}`
            : "נשמח לדעת אם תגיעו"}
      </p>

      <div role="radiogroup" aria-label="האם תגיעו?" className="mt-7 grid gap-3 sm:grid-cols-3">
        {choices.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={status === c.value}
            onClick={() => setStatus(c.value)}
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

      {status === "CONFIRMED" && (
        <div className="rsvp-fade mt-7">
          <div className="divide-y divide-[color-mix(in_srgb,var(--primary)_12%,transparent)]">
            <Counter
              id="adults"
              label="מבוגרים"
              hint={std ? "הערכה בלבד" : "כולל אותך"}
              value={adults}
              min={1}
              max={limit - (w.childrenInvited ? children : 0)}
              onChange={setAdults}
            />
            {w.childrenInvited && <Counter id="children" label="ילדים" value={children} min={0} max={limit - adults} onChange={setChildren} />}
          </div>
          <div className="mt-4 flex items-center justify-between rounded-2xl bg-[color-mix(in_srgb,var(--accent)_12%,white)] px-5 py-3">
            <span>סה״כ מגיעים</span>
            <span className="font-display text-2xl text-[var(--primary)]" aria-live="polite" data-testid="total">
              {total}
            </span>
          </div>
          <p className="mt-2 text-center text-sm text-[var(--ink-soft)]" data-testid="limit-note">
            {total >= limit ? `ההזמנה היא עבור עד ${limit} ${limit === 1 ? "אורח" : "אורחים"}` : `ההזמנה היא עבור עד ${limit} אורחים`}
            {!w.childrenInvited && " · האירוע מיועד למבוגרים בלבד"}
          </p>
          {w.askDietary && (
            <label className="mt-6 block">
              <span className="mb-1.5 block font-semibold">העדפות תזונתיות (לא חובה)</span>
              <input className="rsvp-input" maxLength={300} value={dietary} onChange={(e) => setDietary(e.target.value)} placeholder="צמחוני, טבעוני, ללא גלוטן…" data-testid="dietary" />
            </label>
          )}
        </div>
      )}

      {status && w.askNotes && (
        <label className="mt-5 block">
          <span className="mb-1.5 block font-semibold">{status === "DECLINED" ? "רוצים להשאיר ברכה? (לא חובה)" : "הערות ובקשות מיוחדות (לא חובה)"}</span>
          <textarea className="rsvp-input" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} data-testid="message" />
        </label>
      )}

      {error && (
        <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-center text-red-800" data-testid="rsvp-error">
          {error}
        </p>
      )}

      <div className="mt-7 flex flex-col items-center gap-3">
        <button type="submit" className="rsvp-btn rsvp-btn-primary w-full max-w-xs py-4 text-lg" disabled={!status || busy} data-testid="submit">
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
        ? "לא נוכל להגיע"
        : "עדיין לא יודעים";
  return (
    <div className="mt-4 space-y-1" data-testid="answer-summary">
      <p className="text-lg font-semibold">{label}</p>
      {guest.status === "CONFIRMED" && guest.dietary && <p className="text-sm text-[var(--ink-soft)]">העדפות תזונתיות: {guest.dietary}</p>}
    </div>
  );
}
