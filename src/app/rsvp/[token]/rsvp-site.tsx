"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Bus,
  CalendarCheck,
  CalendarDays,
  CalendarHeart,
  CalendarPlus,
  Check,
  CircleAlert,
  Clock,
  Heart,
  Hourglass,
  Mail,
  MapPin,
  Navigation,
  PenLine,
  Sparkles,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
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
import { LavenderSprig, LeafDivider, OliveBranch } from "./botanical";
import { Gallery, Picture } from "./gallery";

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

const CHOICES: Record<"RSVP" | "SAVE_THE_DATE", { value: Status; title: string; sub: string; icon: LucideIcon }[]> = {
  RSVP: [
    { value: "CONFIRMED", title: "מגיעים", sub: "נשמח לחגוג איתכם", icon: CalendarHeart },
    { value: "DECLINED", title: "לא מגיעים", sub: "נחגוג איתכם ברוח", icon: Mail },
    { value: "UNDECIDED", title: "עדיין לא בטוחים", sub: "נעדכן בהמשך", icon: Hourglass },
  ],
  SAVE_THE_DATE: [
    { value: "CONFIRMED", title: "נשתדל להגיע", sub: "שמרנו את התאריך", icon: CalendarCheck },
    { value: "DECLINED", title: "כנראה שלא", sub: "נחגוג איתכם ברוח", icon: Mail },
    { value: "UNDECIDED", title: "עדיין לא בטוחים", sub: "נעדכן בהמשך", icon: Hourglass },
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

const ICONS = {
  calendar: CalendarDays,
  calendarPlus: CalendarPlus,
  clock: Clock,
  pin: MapPin,
  nav: Navigation,
  check: Check,
  heart: Heart,
  sparkles: Sparkles,
  alert: CircleAlert,
  edit: PenLine,
  food: UtensilsCrossed,
  bus: Bus,
} satisfies Record<string, LucideIcon>;

/** Outline icons (lucide), thin 1.5 stroke, colored by the surrounding text color. */
export function Icon({ name, size = 20, className = "" }: { name: keyof typeof ICONS; size?: number; className?: string }) {
  const C = ICONS[name];
  return <C size={size} strokeWidth={1.5} absoluteStrokeWidth className={`shrink-0 ${className}`} aria-hidden focusable={false} />;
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
      <p className="rsvp-count-card mx-auto flex max-w-sm items-center justify-center gap-2 font-display text-2xl text-[var(--primary)]" data-testid="countdown-done">
        <Icon name="sparkles" size={22} className="rsvp-gold" />
        היום הגדול הגיע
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
    <div className="mx-auto grid max-w-xl grid-cols-4 gap-2 sm:gap-4" role="timer" aria-label="ספירה לאחור לחתונה" data-testid="countdown" data-target={startsAt}>
      {parts.map((x) => (
        <div key={x.key} className="rsvp-count-card">
          <div className="font-display text-[2rem] leading-none tabular-nums text-[var(--primary)] sm:text-[2.75rem]" style={{ direction: "ltr" }} data-testid={`countdown-${x.key}`}>
            {x.value === undefined ? "–" : String(x.value).padStart(2, "0")}
          </div>
          <div className="mt-2 text-[0.8rem] tracking-[0.12em] text-[var(--ink-soft)] sm:text-sm">{x.label}</div>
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
    <p role="alert" id={`${id}-error`} className="rsvp-error mt-2 flex items-center gap-1.5 text-sm font-semibold" data-testid={`error-${id}`}>
      <Icon name="alert" size={16} />
      {text}
    </p>
  );
}

// ── Page ──

const NAV_LINKS = [
  { href: "#rsvp", label: "אישור הגעה", id: "rsvp" },
  { href: "#gallery", label: "רגעים שלנו", id: "gallery" },
  { href: "#details", label: "פרטי האירוע", id: "details" },
];

/** Sticky navigation: transparent over the hero photo, cream once the page scrolls past it. */
function TopNav({ overPhoto, hasGallery, monogram }: { overPhoto: boolean; hasGallery: boolean; monogram: string }) {
  const [solid, setSolid] = useState(!overPhoto);
  useEffect(() => {
    if (!overPhoto) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const hero = document.querySelector<HTMLElement>("[data-section='hero']");
        setSolid(!hero || hero.getBoundingClientRect().bottom < 72);
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [overPhoto]);
  return (
    <nav className={`rsvp-topnav ${solid ? "is-solid" : ""}`} aria-label="ניווט באתר" data-section="topnav" data-testid="topnav">
      <a href="#top" className="font-display text-xl leading-none tracking-wide" aria-label="לראש העמוד">
        {monogram}
      </a>
      <ul className="flex items-center gap-4 text-[0.92rem] sm:gap-8 sm:text-base">
        {NAV_LINKS.filter((l) => hasGallery || l.id !== "gallery").map((l) => (
          <li key={l.id}>
            <a href={l.href} className="rsvp-navlink" data-testid={`navlink-${l.id}`}>
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function SectionTitle({ id, title, sub }: { id: string; title: string; sub?: string }) {
  return (
    <div className="text-center">
      <h2 id={id} className="font-display text-[2.1rem] leading-tight text-[var(--primary)] sm:text-[2.6rem]">
        {title}
      </h2>
      <LeafDivider className="mt-3" />
      {sub && <p className="mx-auto mt-3 max-w-md text-[var(--ink-soft)]">{sub}</p>}
    </div>
  );
}

export function RsvpSite({ view, token, mode }: { view: PublicView; token: string; mode: Mode }) {
  const w = view.wedding;
  const vars = {
    "--bg": w.theme.background,
    "--surface": w.theme.surface,
    "--primary": w.theme.primary,
    "--accent": w.theme.accent,
  } as CSSProperties;
  const hero = w.heroPhoto;
  const coverUrl = !hero && w.coverImageUrl ? w.coverImageUrl : "";
  const overPhoto = !!(hero || coverUrl);
  const hasNav = !!(w.nav.waze || w.nav.google);
  const hasCalendar = !!(w.hasCalendar || w.googleCalendar);
  const monogram = w.brideName && w.groomName ? `${w.brideName[0]}·${w.groomName[0]}` : w.couple;
  const names =
    w.brideName && w.groomName ? (
      <>
        <span>{w.brideName}</span>
        <span className="rsvp-amp mx-3 sm:mx-5">&amp;</span>
        <span>{w.groomName}</span>
      </>
    ) : (
      w.couple
    );

  return (
    <main id="top" className="rsvp-shell min-h-screen overflow-x-clip" style={vars}>
      {mode !== "guest" && (
        <div className="relative z-40 bg-[var(--primary)] px-4 py-2 text-center text-sm text-white" data-testid="admin-banner">
          {mode === "preview" ? "תצוגה מקדימה למנהלים – אורח/ת לדוגמה, השליחה לא נשמרת" : "אתם צופים בעמוד של אורח/ת כמנהלים – שליחת הטופס תעדכן את התשובה שלו/ה"}
        </div>
      )}

      {/* 1. Sticky navigation */}
      <TopNav overPhoto={overPhoto} hasGallery={w.gallery.length > 0} monogram={monogram} />

      {/* 2. Hero: the couple's photograph with names and date */}
      {overPhoto ? (
        <header className="rsvp-hero" data-section="hero" data-testid="section-hero">
          {hero ? (
            <Picture
              photo={hero}
              sizes="100vw"
              eager
              className="absolute inset-0"
              imgClassName="rsvp-hero-img h-full w-full object-cover"
              style={{ objectPosition: `${hero.focusX}% ${hero.focusY}%` }}
              testId="hero-photo"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={coverUrl} alt="" className="rsvp-hero-img absolute inset-0 h-full w-full object-cover" data-testid="hero-photo" />
          )}
          <div className="rsvp-hero-scrim" aria-hidden />
          <div className="relative z-10 flex flex-col items-center px-5 pt-20 text-center text-white sm:pt-32">
            <p className="rsvp-fade rsvp-eyebrow text-[#fbf3e3]">{w.headline || (view.phase === "SAVE_THE_DATE" ? "שמרו את התאריך" : "מתחתנים")}</p>
            <h1 className="rsvp-fade rsvp-delay-1 rsvp-hero-names mt-3 whitespace-nowrap font-display text-[2.9rem] font-medium leading-[1.1] min-[400px]:text-[3.2rem] sm:mt-4 sm:text-[5.6rem]" data-testid="couple">
              {names}
            </h1>
            {w.dateShort && (
              <p className="rsvp-fade rsvp-delay-2 rsvp-hero-date mt-3 font-display text-xl tracking-[0.18em] sm:mt-5 sm:text-2xl" data-testid="hero-date">
                <span aria-hidden className="rsvp-hero-line" />
                <span style={{ direction: "ltr", unicodeBidi: "isolate" }}>{w.dateShort}</span>
                <span aria-hidden className="rsvp-hero-line" />
              </p>
            )}
            {w.venueName && <p className="rsvp-fade rsvp-delay-3 mt-2 text-base tracking-wide text-[#fbf3e3] sm:text-lg">{w.venueName}</p>}
          </div>
        </header>
      ) : (
        <header className="relative px-6 pb-16 pt-20 text-center sm:pt-28" data-section="hero" data-testid="section-hero">
          <OliveBranch className="pointer-events-none absolute -top-2 right-0 w-48 opacity-70 sm:w-72" />
          <OliveBranch flip className="pointer-events-none absolute -top-2 left-0 w-48 opacity-70 sm:w-72" />
          <p className="rsvp-fade rsvp-eyebrow text-[var(--accent)]">{w.headline || (view.phase === "SAVE_THE_DATE" ? "שמרו את התאריך" : "מתחתנים")}</p>
          <h1 className="rsvp-fade rsvp-delay-1 mt-4 font-display text-[3.4rem] font-medium leading-[1.05] text-[var(--primary)] sm:text-[5.6rem]" data-testid="couple">
            {names}
          </h1>
          {w.dateShort && (
            <p className="rsvp-fade rsvp-delay-2 mt-5 font-display text-xl tracking-[0.18em] text-[var(--primary)] sm:text-2xl" data-testid="hero-date">
              <span style={{ direction: "ltr", unicodeBidi: "isolate" }}>{w.dateShort}</span>
            </p>
          )}
          {w.invitationImageUrl && (
            <figure className="rsvp-fade rsvp-delay-3 rsvp-card mx-auto mt-9 w-full max-w-md overflow-hidden p-3" data-testid="invitation-image">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.invitationImageUrl} alt={`ההזמנה לחתונה של ${w.couple}`} className="w-full rounded-[1.25rem]" decoding="async" />
            </figure>
          )}
        </header>
      )}

      {/* 3. Countdown and the personal greeting */}
      <section className={`relative z-10 px-4 ${overPhoto ? "-mt-14 sm:-mt-16" : ""}`} data-section="countdown" data-testid="section-countdown" aria-label="ספירה לאחור">
        {w.showCountdown && w.startsAt && <Countdown startsAt={w.startsAt} />}
        <div className="mx-auto mt-12 max-w-xl text-center">
          <LavenderSprig className="mx-auto h-16 w-6" />
          <p className="mt-3 font-display text-[1.75rem] leading-snug text-[var(--primary)] sm:text-[2rem]" data-testid="greeting">
            {w.greeting}
          </p>
          {w.intro && <p className="mx-auto mt-4 max-w-lg whitespace-pre-line text-lg leading-relaxed text-[var(--ink-soft)]">{w.intro}</p>}
        </div>
      </section>

      {/* 4. RSVP questionnaire, on a soft pistachio band */}
      <section id="rsvp" className="rsvp-band mt-14" data-section="rsvp" data-testid="section-rsvp" aria-labelledby="rsvp-title">
        <svg className="rsvp-arch" viewBox="0 0 1440 56" preserveAspectRatio="none" aria-hidden focusable="false">
          <path d="M0 56 C 380 0 1060 0 1440 56 Z" />
        </svg>
        <div className="rsvp-band-body">
          <OliveBranch className="pointer-events-none absolute -top-4 right-2 w-40 opacity-80 sm:right-10 sm:w-60" />
          <LavenderSprig flip className="pointer-events-none absolute bottom-6 left-3 hidden h-28 w-9 opacity-80 sm:block" />
          <div className="relative mx-auto max-w-2xl px-5 py-6 sm:px-8">
            <RsvpForm view={view} token={token} mode={mode} />
          </div>
        </div>
        <svg className="rsvp-arch rsvp-arch-bottom" viewBox="0 0 1440 56" preserveAspectRatio="none" aria-hidden focusable="false">
          <path d="M0 0 C 380 56 1060 56 1440 0 Z" />
        </svg>
      </section>

      {/* 5. Gallery */}
      {w.gallery.length > 0 && (
        <section id="gallery" className="mx-auto mt-16 max-w-6xl px-0 md:px-6" data-section="gallery" data-testid="section-gallery" aria-labelledby="gallery-title">
          <div className="px-5">
            <SectionTitle id="gallery-title" title="רגעים שלנו" sub="כמה מהרגעים שהביאו אותנו עד לכאן" />
          </div>
          <Reveal className="mt-9">
            <Gallery photos={w.gallery} />
          </Reveal>
          <p className="mt-3 flex items-center justify-center gap-1.5 text-sm text-[var(--ink-soft)] md:hidden">החליקו לתמונות נוספות · הקישו להגדלה</p>
        </section>
      )}

      {/* 6. Wedding details */}
      <section id="details" className="mx-auto mt-20 max-w-2xl px-5" data-section="details" data-testid="section-details" aria-labelledby="details-title">
        <SectionTitle id="details-title" title="פרטי האירוע" />
        <Reveal>
          <dl className="rsvp-card relative mt-8 space-y-6 overflow-hidden p-7 text-lg sm:p-9">
            <OliveBranch flip className="pointer-events-none absolute -bottom-3 -left-6 w-36 opacity-40" />
            {w.dateText && (
              <DetailRow icon="calendar" term="תאריך">
                <span data-testid="wedding-date">{w.dateText}</span>
              </DetailRow>
            )}
            {w.time && (
              <DetailRow icon="clock" term="שעה">
                <span data-testid="wedding-time">
                  קבלת פנים בשעה <span style={{ direction: "ltr", unicodeBidi: "isolate" }}>{w.time}</span>
                </span>
              </DetailRow>
            )}
            {(w.venueName || w.venueAddress) && (
              <DetailRow icon="pin" term="מקום">
                {w.venueName && (
                  <span className="block font-semibold" data-testid="venue-name">
                    {w.venueName}
                  </span>
                )}
                {w.venueAddress && <span className="block text-[var(--ink-soft)]">{w.venueAddress}</span>}
              </DetailRow>
            )}
          </dl>
        </Reveal>
        {overPhoto && w.invitationImageUrl && (
          <Reveal>
            <figure className="rsvp-card mx-auto mt-8 w-full max-w-md overflow-hidden p-3" data-testid="invitation-image">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.invitationImageUrl} alt={`ההזמנה לחתונה של ${w.couple}`} className="w-full rounded-[1.25rem]" loading="lazy" decoding="async" />
            </figure>
          </Reveal>
        )}
      </section>

      {/* 7. Navigation and calendar */}
      {(hasNav || hasCalendar) && (
        <section className="mx-auto mt-8 grid max-w-2xl gap-3 px-5 sm:grid-cols-2" data-section="actions" data-testid="section-actions" aria-label="ניווט והוספה ליומן">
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
          {w.hasCalendar && (
            <a className="rsvp-btn rsvp-btn-outline" href={`/rsvp/${token}/calendar`} data-testid="add-calendar">
              <Icon name="calendarPlus" /> הוספה ליומן
            </a>
          )}
          {w.googleCalendar && (
            <a className="rsvp-btn rsvp-btn-outline" href={w.googleCalendar} target="_blank" rel="noopener noreferrer" data-testid="add-google-calendar">
              <Icon name="calendarPlus" /> Google Calendar
            </a>
          )}
        </section>
      )}

      {/* 8. Footer */}
      <footer className="relative mt-20 overflow-hidden px-6 pb-14 pt-12 text-center" data-section="footer" data-testid="footer">
        <OliveBranch className="mx-auto w-44 opacity-90" />
        <p className="mt-4 font-display text-3xl text-[var(--primary)]">{w.couple}</p>
        {w.dateShort && (
          <p className="mt-2 tracking-[0.2em] text-[var(--ink-soft)]" style={{ direction: "ltr" }}>
            {w.dateShort}
          </p>
        )}
        {w.footer && <p className="mx-auto mt-5 max-w-md whitespace-pre-line text-[var(--ink-soft)]">{w.footer}</p>}
      </footer>
    </main>
  );
}

function DetailRow({ icon, term, children }: { icon: "calendar" | "clock" | "pin"; term: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-4">
      <dt className="rsvp-detail-icon">
        <Icon name={icon} size={20} />
        <span className="sr-only">{term}</span>
      </dt>
      <dd className="pt-1.5">{children}</dd>
    </div>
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
        <LeafDivider className="mt-3" />
        {answered && <AnswerSummary guest={guest} std={std} />}
        <p className="mt-6 text-lg text-[var(--ink-soft)]">{closedText}</p>
      </div>
    );
  }

  if (!editing) {
    const status = guest.status;
    const title =
      status === "CONFIRMED" ? (std ? "תודה! שמחים לשמוע" : "תודה! נרשמתם") : status === "DECLINED" ? "תודה שעדכנתם" : "קיבלנו, תודה!";
    const text =
      status === "CONFIRMED"
        ? std
          ? "ההזמנה הרשמית תגיע בהמשך."
          : w.thankYouAttending || "מחכים לחגוג איתכם!"
        : status === "DECLINED"
          ? w.thankYouDeclined || "חבל שלא תוכלו להגיע – נשמח לחגוג איתכם בהזדמנות אחרת"
          : w.deadlineText && !std
            ? `נשמח לתשובה סופית עד ${w.deadlineText}.`
            : "נשמח לעדכון כשתדעו.";
    return (
      <div className="text-center" data-testid="confirmation">
        <div className="rsvp-fade mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[var(--accent)] rsvp-gold">
          <Icon name={status === "DECLINED" ? "heart" : "check"} size={26} />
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
              <Icon name="edit" size={18} />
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
      <LeafDivider className="mt-3" />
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
            <c.icon size={26} strokeWidth={1.5} absoluteStrokeWidth className="rsvp-choice-icon mx-auto" aria-hidden focusable={false} />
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
                    <span className="rsvp-check-mark" aria-hidden>
                      <Icon name="check" size={14} />
                    </span>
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
                    {QUESTION_TEXT.allergy} <span className="rsvp-error" aria-hidden>*</span>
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
                    {QUESTION_TEXT.pickup} <span className="rsvp-error" aria-hidden>*</span>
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
        <p role="alert" className="rsvp-error rsvp-error-box mt-5 flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-center" data-testid="rsvp-error">
          <Icon name="alert" size={18} />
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
        <p className="flex items-center justify-center gap-1.5 text-sm text-[var(--ink-soft)]" data-testid="summary-diet">
          <Icon name="food" size={16} className="rsvp-gold" />
          אוכל: {diet}
        </p>
      )}
      {guest.status === "CONFIRMED" && !std && guest.needsTransport !== null && (
        <p className="flex items-center justify-center gap-1.5 text-sm text-[var(--ink-soft)]" data-testid="summary-transport">
          <Icon name="bus" size={16} className="rsvp-gold" />
          {guest.needsTransport ? `הסעה: כן, מ${guest.transportPickup}` : "הסעה: לא צריכים"}
        </p>
      )}
    </div>
  );
}
