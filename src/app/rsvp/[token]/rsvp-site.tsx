"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Baby,
  Bus,
  CalendarDays,
  CalendarPlus,
  Check,
  CircleAlert,
  Clock,
  Heart,
  Leaf,
  MapPin,
  Menu,
  MessageSquareText,
  Minus,
  Navigation,
  PenLine,
  Plus,
  Sparkles,
  Users,
  UtensilsCrossed,
  X,
  type LucideIcon,
} from "lucide-react";
import type { PublicGuest, PublicView } from "@/lib/rsvp/service";
import { heroSizes } from "@/lib/photos-shared";
import { countdownParts, msToNextTick } from "@/lib/rsvp/countdown";
import {
  ALLERGY_MAX,
  DIET_OPTIONS,
  MEALS,
  MIN_ADULTS,
  PICKUP_MAX,
  QUESTION_TEXT,
  dietSummary,
  fitMeals,
  mealMax,
  partyBounds,
  toggleDiet,
  extrasErrors,
  type DietChoice,
  type ExtrasField,
  type MealField,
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

const CHOICES: Record<"RSVP" | "SAVE_THE_DATE", { value: Status; title: string }[]> = {
  RSVP: [
    { value: "CONFIRMED", title: "מגיעים בשמחה!" },
    { value: "DECLINED", title: "לצערנו לא נגיע" },
    { value: "UNDECIDED", title: "עדיין לא בטוחים" },
  ],
  SAVE_THE_DATE: [
    { value: "CONFIRMED", title: "נשתדל להגיע" },
    { value: "DECLINED", title: "כנראה שלא" },
    { value: "UNDECIDED", title: "עדיין לא בטוחים" },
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
  users: Users,
  baby: Baby,
  note: MessageSquareText,
  leaf: Leaf,
  menu: Menu,
  close: X,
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
    <div dir="ltr" className="mx-auto grid max-w-xl grid-cols-4 gap-2 sm:gap-4" role="timer" aria-label="ספירה לאחור לחתונה" data-testid="countdown" data-target={startsAt}>
      {parts.map((x) => (
        <div key={x.key} className="rsvp-count-card">
          <div className="font-display text-[2rem] font-semibold leading-none tabular-nums text-[var(--primary-ink)] sm:text-[2.75rem]" style={{ direction: "ltr" }} data-testid={`countdown-${x.key}`}>
            {x.value === undefined ? "–" : String(x.value).padStart(2, "0")}
          </div>
          <div className="mt-2 text-[0.8rem] tracking-[0.12em] text-[var(--ink-soft)] sm:text-sm">{x.label}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * A quantity counter: minus · value · plus. The buttons switch off at the limits; the value is a
 * spinbutton, so arrow keys, Home and End work too. Laid out left-to-right like a number line.
 */
function Stepper({
  id,
  label,
  noun,
  hint,
  icon,
  value,
  min,
  max,
  onChange,
  error,
  compact = false,
}: {
  id: string;
  label: string;
  /** Short name for the buttons' labels ("מבוגרים"). */
  noun: string;
  hint?: string;
  icon?: keyof typeof ICONS;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  error?: string;
  compact?: boolean;
}) {
  const go = (v: number) => {
    const next = Math.min(max, Math.max(min, v));
    if (next !== value) onChange(next);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step: Record<string, number> = { ArrowUp: value + 1, ArrowRight: value + 1, ArrowDown: value - 1, ArrowLeft: value - 1, Home: min, End: max };
    if (e.key in step) {
      e.preventDefault();
      go(step[e.key]);
    }
  };
  return (
    <div className={`rsvp-stepper-row ${compact ? "is-compact" : ""}`} data-testid={`${id}-stepper`}>
      <span id={`${id}-label`} className={compact ? "rsvp-stepper-label font-semibold" : "rsvp-field-label rsvp-stepper-label"}>
        {icon && <Icon name={icon} size={20} className="text-[var(--olive-stem)]" />}
        <span>
          {label}
          {hint && <span className="block text-sm font-normal text-[var(--ink-soft)]">{hint}</span>}
        </span>
      </span>
      <div className="rsvp-stepper" dir="ltr" role="group" aria-labelledby={`${id}-label`}>
        <button type="button" className="rsvp-step-btn" onClick={() => go(value - 1)} disabled={value <= min} aria-label={`פחות ${noun}`} data-testid={`${id}-minus`}>
          <Minus size={20} strokeWidth={1.75} aria-hidden focusable={false} />
        </button>
        <span
          role="spinbutton"
          tabIndex={0}
          aria-labelledby={`${id}-label`}
          aria-valuenow={value}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onKeyDown={onKey}
          className="rsvp-step-value"
          data-testid={`${id}-value`}
        >
          {value}
        </span>
        <button type="button" className="rsvp-step-btn" onClick={() => go(value + 1)} disabled={value >= max} aria-label={`עוד ${noun}`} data-testid={`${id}-plus`}>
          <Plus size={20} strokeWidth={1.75} aria-hidden focusable={false} />
        </button>
      </div>
      {error && (
        <div className="basis-full">
          <FieldError id={id} text={error} />
        </div>
      )}
    </div>
  );
}

/** Hebrew text with number ranges ("3–10") kept in reading order inside right-to-left lines. */
function BidiLabel({ text }: { text: string }) {
  return (
    <>
      {/* A non-breaking space keeps "גילאי 3–10" on one line */}
      {text.replace(/ (\d+–\d+)/g, " $1").split(/(\d+–\d+)/).map((part, i) =>
        i % 2 ? (
          <bdi key={i} dir="ltr" className="whitespace-nowrap">
            {part}
          </bdi>
        ) : (
          part
        ),
      )}
    </>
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
  { href: "#rsvp", label: "אישורי הגעה", id: "rsvp" },
  { href: "#details", label: "פרטים חשובים", id: "details" },
  { href: "#gallery", label: "גלריה", id: "gallery" },
];

/** Sticky cream navigation: section links with thin separators, and a menu with the practical links. */
function TopNav({ links, extra }: { links: typeof NAV_LINKS; extra: { href: string; label: string; external?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, [open]);
  return (
    <nav ref={ref} className="rsvp-topnav is-solid" aria-label="ניווט באתר" data-section="topnav" data-testid="topnav">
      <ul className="flex items-center text-[0.95rem] sm:text-base">
        {links.map((l, i) => (
          <li key={l.id} className="flex items-center">
            {i > 0 && <span className="rsvp-nav-sep" aria-hidden />}
            <a href={l.href} className="rsvp-navlink" data-testid={`navlink-${l.id}`}>
              {l.label}
            </a>
          </li>
        ))}
      </ul>
      <button type="button" className="rsvp-menu-btn" aria-expanded={open} aria-controls="site-menu" aria-label={open ? "סגירת התפריט" : "תפריט"} onClick={() => setOpen((o) => !o)} data-testid="menu-button">
        <Icon name={open ? "close" : "menu"} size={26} />
      </button>
      {open && (
        <ul id="site-menu" className="rsvp-menu" data-testid="site-menu">
          {[...links, ...extra].map((l) => (
            <li key={l.href}>
              <a href={l.href} onClick={() => setOpen(false)} {...("external" in l && l.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                {l.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

/** "—— רגעים שלנו ♡ ——" */
function LinedTitle({ id, title }: { id: string; title: string }) {
  return (
    <div className="flex items-center justify-center gap-4 px-5 sm:gap-6">
      <span className="rsvp-title-line" aria-hidden />
      <h2 id={id} className="flex items-center gap-3 whitespace-nowrap font-display text-[2rem] font-semibold text-[var(--primary)] sm:text-[2.6rem]">
        {title}
        <Icon name="heart" size={26} className="text-[var(--caramel)]" />
      </h2>
      <span className="rsvp-title-line" aria-hidden />
    </div>
  );
}

function LavenderBunch({ className = "", testId }: { className?: string; testId?: string }) {
  return (
    <div className={`pointer-events-none flex items-end ${className}`} aria-hidden data-testid={testId}>
      <LavenderSprig className="h-full w-auto -rotate-12" />
      <LavenderSprig flip className="-ms-3 h-[85%] w-auto rotate-6" />
      <LavenderSprig className="-ms-3 h-[70%] w-auto rotate-[18deg]" />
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
  const hasCalendar = !!(w.hasCalendar || w.googleCalendar);
  const subtitle = w.headline || (view.phase === "SAVE_THE_DATE" ? "שמרו את התאריך" : "החתונה שלנו");
  const links = NAV_LINKS.filter((l) => w.gallery.length > 0 || l.id !== "gallery");
  const extra = [
    ...(w.nav.waze ? [{ href: w.nav.waze, label: "ניווט ב-Waze", external: true }] : []),
    ...(w.nav.google ? [{ href: w.nav.google, label: "Google Maps", external: true }] : []),
    ...(w.hasCalendar ? [{ href: `/rsvp/${token}/calendar`, label: "הוספה ליומן" }] : []),
  ];
  const names =
    w.brideName && w.groomName ? (
      <>
        {w.brideName}
        <span className="rsvp-amp mx-3 sm:mx-4">&amp;</span>
        {w.groomName}
      </>
    ) : (
      w.couple
    );
  const heading = (light: boolean) => (
    <>
      <OliveBranch className={`rsvp-fade mx-auto w-24 sm:w-32 ${light ? "rsvp-sprig-light" : ""}`} />
      <h1 className="rsvp-fade rsvp-delay-1 rsvp-hero-names mt-1 whitespace-nowrap font-display text-[2.7rem] font-semibold leading-[1.15] min-[400px]:text-[3rem] sm:text-[4.4rem]" data-testid="couple">
        {names}
      </h1>
      <p className="rsvp-fade rsvp-delay-1 mt-1 font-display text-[1.6rem] sm:text-[2.1rem]">{subtitle}</p>
      {w.dateShort && (
        <p className="rsvp-fade rsvp-delay-2 rsvp-hero-date mt-3 font-display text-2xl tracking-[0.12em]" data-testid="hero-date">
          <span aria-hidden className="rsvp-hero-line" />
          <span style={{ direction: "ltr", unicodeBidi: "isolate" }}>{w.dateShort}</span>
          <span aria-hidden className="rsvp-hero-line" />
        </p>
      )}
    </>
  );

  return (
    <main id="top" className="rsvp-shell min-h-screen overflow-x-clip" style={vars}>
      {mode !== "guest" && (
        <div className="relative z-40 bg-[var(--primary)] px-4 py-2 text-center text-sm text-white" data-testid="admin-banner">
          {mode === "preview" ? "תצוגה מקדימה למנהלים – אורח/ת לדוגמה, השליחה לא נשמרת" : "אתם צופים בעמוד של אורח/ת כמנהלים – שליחת הטופס תעדכן את התשובה שלו/ה"}
        </div>
      )}

      {/* 1. Sticky navigation */}
      <TopNav links={links} extra={extra} />

      {/* 2. Hero photograph with the names and date */}
      {overPhoto ? (
        <header className="rsvp-hero" data-section="hero" data-testid="section-hero">
          {hero ? (
            <Picture
              photo={hero}
              sizes={heroSizes(hero)}
              eager
              className="absolute inset-0"
              imgClassName="rsvp-hero-img h-full w-full object-cover"
              style={
                {
                  "--fx": `${hero.focusX}%`,
                  "--fy": `${hero.focusY}%`,
                  "--dfx": `${hero.desktopFocusX ?? hero.focusX}%`,
                  "--dfy": `${hero.desktopFocusY ?? hero.focusY}%`,
                } as CSSProperties
              }
              testId="hero-photo"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={coverUrl} alt="" className="rsvp-hero-img absolute inset-0 h-full w-full object-cover" data-testid="hero-photo" />
          )}
          <div className="rsvp-hero-scrim" aria-hidden />
          <OliveBranch className="rsvp-hero-olive" />
          <LavenderBunch className="rsvp-hero-lavender" />
          <div className="rsvp-hero-text text-white">{heading(true)}</div>
          <svg className="rsvp-hero-wave" viewBox="0 0 1440 80" preserveAspectRatio="none" aria-hidden focusable="false">
            <path d="M0 52 C 260 18 520 4 760 26 C 1000 48 1220 58 1440 30 L1440 80 L0 80 Z" />
          </svg>
        </header>
      ) : (
        <header className="relative px-6 pb-10 pt-14 text-center text-[var(--primary)] sm:pt-20" data-section="hero" data-testid="section-hero">
          {heading(false)}
          {w.invitationImageUrl && (
            <figure className="rsvp-fade rsvp-delay-3 rsvp-card mx-auto mt-9 w-full max-w-md overflow-hidden p-3" data-testid="invitation-image">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.invitationImageUrl} alt={`ההזמנה לחתונה של ${w.couple}`} className="w-full rounded-[1.25rem]" decoding="async" />
            </figure>
          )}
        </header>
      )}

      {/* 3. Countdown */}
      <section className="relative px-4 pt-4" data-section="countdown" data-testid="section-countdown" aria-labelledby="countdown-title">
        <OliveBranch flip className="pointer-events-none absolute -left-6 top-1 w-24 rotate-[-28deg] opacity-90 sm:left-2 sm:w-32 lg:left-[4%] lg:top-10 lg:w-48" testId="deco-countdown" />
        {w.showCountdown && w.startsAt && (
          <>
            <h2 id="countdown-title" className="text-center font-display text-[1.6rem] font-semibold text-[var(--primary)] sm:text-[2rem]">
              עד החתונה נשארו:
            </h2>
            <div className="mt-4">
              <Countdown startsAt={w.startsAt} />
            </div>
          </>
        )}
      </section>

      {/* 4. RSVP questionnaire in a soft pistachio panel */}
      <section id="rsvp" className="relative mx-auto mt-10 max-w-3xl px-3 sm:px-6" data-section="rsvp" data-testid="section-rsvp" aria-labelledby="rsvp-title">
        <div className="rsvp-panel">
          <LavenderBunch className="absolute -right-2 top-3 h-20 sm:-right-10 sm:top-6 sm:h-44" testId="deco-rsvp" />
          <OliveBranch flip className="pointer-events-none absolute hidden rotate-[62deg] sm:-right-14 sm:top-48 sm:block sm:w-36" />
          <div className="relative">
            <p className="text-center text-[1.05rem] text-[var(--primary-ink)]" data-testid="greeting">
              {w.greeting}
            </p>
            {w.intro && <p className="mx-auto mt-2 max-w-lg whitespace-pre-line text-center leading-relaxed text-[var(--ink-soft)]">{w.intro}</p>}
            <div className="mt-3">
              <RsvpForm view={view} token={token} mode={mode} />
            </div>
          </div>
        </div>
      </section>

      {/* 5. Gallery */}
      {w.gallery.length > 0 && (
        <section id="gallery" className="mx-auto mt-16 max-w-5xl md:px-6" data-section="gallery" data-testid="section-gallery" aria-labelledby="gallery-title">
          <LinedTitle id="gallery-title" title="רגעים שלנו" />
          <Reveal className="mt-8">
            <Gallery photos={w.gallery} />
          </Reveal>
          <p className="mt-3 text-center text-sm text-[var(--ink-soft)] md:hidden">החליקו לתמונות נוספות · הקישו להגדלה</p>
        </section>
      )}

      {/* 6. Event details band */}
      <section id="details" className="mt-16" data-section="details" data-testid="section-details" aria-labelledby="details-title">
        <h2 id="details-title" className="sr-only">
          פרטים חשובים
        </h2>
        <div className="rsvp-details-band">
          <OliveBranch className="pointer-events-none absolute right-2 top-1/2 hidden w-40 -translate-y-1/2 rotate-[70deg] opacity-90 lg:block" />
          <OliveBranch flip className="pointer-events-none absolute left-2 top-1/2 hidden w-40 -translate-y-1/2 rotate-[-70deg] opacity-90 lg:block" />
          <dl className="relative mx-auto grid max-w-3xl grid-cols-3">
            <DetailItem icon="clock" term="שעת קבלת פנים">
              {w.time ? (
                <span data-testid="wedding-time" style={{ direction: "ltr", unicodeBidi: "isolate" }}>
                  {w.time}
                </span>
              ) : (
                <span className="text-[var(--ink-soft)]">יעודכן בקרוב</span>
              )}
            </DetailItem>
            <DetailItem icon="calendar" term="תאריך">
              <span data-testid="wedding-date">
                <span className="block" style={{ direction: "ltr", unicodeBidi: "isolate" }}>
                  {w.dateShort}
                </span>
                {w.dateText && <span className="block text-sm text-[var(--ink-soft)]">{w.dateText.split(",")[0]}</span>}
              </span>
            </DetailItem>
            <DetailItem icon="pin" term="מקום">
              {w.venueName ? (
                <span className="block" data-testid="venue-name">
                  {w.venueName}
                </span>
              ) : (
                <span className="text-[var(--ink-soft)]">יעודכן בקרוב</span>
              )}
              {w.venueAddress && <span className="block text-sm text-[var(--ink-soft)]">{w.venueAddress}</span>}
            </DetailItem>
          </dl>
        </div>
        {overPhoto && w.invitationImageUrl && (
          <Reveal>
            <figure className="rsvp-card mx-auto mt-10 w-full max-w-md overflow-hidden p-3" data-testid="invitation-image">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.invitationImageUrl} alt={`ההזמנה לחתונה של ${w.couple}`} className="w-full rounded-[1.25rem]" loading="lazy" decoding="async" />
            </figure>
          </Reveal>
        )}
      </section>

      {/* 7. Navigation and calendar */}
      {(w.nav.waze || w.nav.google || hasCalendar) && (
        <section className="mx-auto mt-10 grid max-w-2xl gap-3 px-5 sm:grid-cols-2" data-section="actions" data-testid="section-actions" aria-label="ניווט והוספה ליומן">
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
      <footer className="relative mt-16 px-6 pb-14 pt-8 text-center" data-section="footer" data-testid="footer">
        <LeafDivider />
        <p className="mt-4 font-display text-3xl font-semibold text-[var(--primary)]">{w.couple}</p>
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

function DetailItem({ icon, term, children }: { icon: "calendar" | "clock" | "pin"; term: string; children: ReactNode }) {
  return (
    <div className="rsvp-detail">
      <Icon name={icon} size={30} className="mx-auto text-[var(--primary)]" />
      <dt className="mt-2 font-display text-[1.15rem] font-semibold text-[var(--primary-ink)] sm:text-[1.35rem]">{term}</dt>
      <dd className="mt-1 text-[1.02rem] sm:text-lg">{children}</dd>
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
  kidsMeals: number | null;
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
    kidsMeals: g.kidsMeals,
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
  const childrenAllowed = w.childrenInvited && limit > 1;
  const bounds = partyBounds(limit, f.adults ?? MIN_ADULTS, kids);
  const mealCounts = { veganMeals: f.veganMeals, vegetarianMeals: f.vegetarianMeals, kidsMeals: f.kidsMeals };
  const specialMeals = MEALS.reduce((a, m) => a + (f.diet.includes(m.choice) ? (f[m.field] ?? 0) : 0), 0);

  const closedText = useMemo(() => {
    if (view.closed === "disabled") return "אישורי ההגעה סגורים כרגע.";
    if (view.closed === "over") return "האירוע כבר התקיים – תודה שחגגתם איתנו!";
    if (view.closed === "deadline") return "המועד האחרון לאישור הגעה עבר. לשינויים אפשר לפנות לזוג.";
    return "";
  }, [view.closed]);

  /** Change the party; the meal counters shrink with it so they never exceed the people coming. */
  function setParty(adults: number, children: number) {
    const c = w.childrenInvited ? children : 0;
    // No children coming: no children's meals.
    const diet = c === 0 ? f.diet.filter((d) => d !== "kids") : f.diet;
    const counts = fitMeals({ veganMeals: f.veganMeals, vegetarianMeals: f.vegetarianMeals, kidsMeals: diet.includes("kids") ? f.kidsMeals : null }, adults + c, c);
    set({ adults, children, diet, ...counts });
  }
  function chooseDiet(v: DietChoice) {
    if (v === "kids" && kids === 0) return;
    const diet = toggleDiet(f.diet, v);
    // A newly chosen meal starts at one; an unchosen one is cleared.
    const counts = Object.fromEntries(MEALS.map((m) => [m.field, diet.includes(m.choice) ? (f[m.field] ?? 1) : null])) as Record<MealField, number | null>;
    set({ diet, ...counts });
  }

  function focusField(field: string) {
    const el = document.querySelector<HTMLElement>(`[data-field="${field}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    (el?.querySelector<HTMLElement>("[role=spinbutton]") ?? el?.querySelector<HTMLElement>("input, textarea, button:not([disabled])"))?.focus({ preventScroll: true });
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
        { dietChoices: f.diet, ...mealCounts, allergyDetails: f.allergy, needsTransport: f.transport, transportPickup: f.pickup },
        cfg,
        total,
        kids,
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
            kidsMeals: f.diet.includes("kids") ? f.kidsMeals : null,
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
        kidsMeals: none ? null : (body.kidsMeals ?? null),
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
        <h2 id="rsvp-title" className="font-display text-[2.3rem] font-semibold text-[var(--primary)]">
          {std ? "שמרו את התאריך" : "אישורי הגעה"}
        </h2>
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
        <div className="rsvp-fade mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[var(--caramel)] bg-[var(--paper)] text-[var(--primary)]">
          <Icon name={status === "DECLINED" ? "heart" : "check"} size={26} />
        </div>
        <h2 id="rsvp-title" className="rsvp-fade rsvp-delay-1 mt-5 font-display text-[2rem] font-semibold text-[var(--primary)]" data-testid="confirmation-title">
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
  return (
    <form onSubmit={submit} noValidate data-testid="rsvp-form">
      <h2 id="rsvp-title" className="text-center font-display text-[2.3rem] font-semibold leading-tight text-[var(--primary)] sm:text-[2.9rem]">
        {std ? "תוכלו להגיע?" : "אישורי הגעה"}
      </h2>
      <p className="mt-2 flex items-center justify-center gap-2 text-center text-[1.05rem] font-semibold text-[var(--primary-ink)]">
        {std ? "זו עדיין לא ההזמנה הרשמית – רק נשמח לדעת אם לשמור לכם מקום" : "נשמח לדעת אם תגיעו לחגוג איתנו"}
        {!std && <Icon name="heart" size={18} />}
      </p>
      {!std && w.deadlineText && <p className="mt-1 text-center text-sm text-[var(--ink-soft)]">נשמח לתשובתכם עד {w.deadlineText}</p>}

      <div role="radiogroup" aria-label="האם תגיעו?" className="mt-7 flex flex-wrap justify-center gap-3">
        {choices.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={f.status === c.value}
            onClick={() => set({ status: c.value, ...(c.value === "CONFIRMED" && f.adults === null ? { adults: 1 } : {}) })}
            className="rsvp-pill"
            data-testid={`choice-${c.value}`}
          >
            {c.title}
          </button>
        ))}
      </div>

      {attending && (
        <div className="rsvp-fade mt-6 grid items-start gap-3 sm:grid-cols-2" data-testid="attending-questions">
          <div className="rsvp-field" data-field="adults">
            <Stepper
              id="adults"
              icon="users"
              label="מבוגרים"
              noun="מבוגרים"
              hint={std ? "הערכה בלבד" : "כולל אותך"}
              value={f.adults ?? MIN_ADULTS}
              min={MIN_ADULTS}
              max={bounds.maxAdults}
              onChange={(n) => setParty(n, f.children)}
              error={fieldErrors.adults}
            />
          </div>
          {childrenAllowed && (
            <div className="rsvp-field" data-field="children">
              <Stepper id="children" icon="baby" label="ילדים" noun="ילדים" value={f.children} min={0} max={bounds.maxChildren} onChange={(n) => setParty(f.adults ?? MIN_ADULTS, n)} />
            </div>
          )}
          <div className="rsvp-field flex flex-wrap items-center justify-between gap-x-4 gap-y-1 sm:col-span-2">
            <span className="font-semibold">
              סה״כ מגיעים:{" "}
              <span className="font-display text-2xl text-[var(--primary)]" aria-live="polite" data-testid="total">
                {total}
              </span>
            </span>
            <span className="text-sm text-[var(--ink-soft)]" data-testid="limit-note">
              ההזמנה היא עבור עד {limit} {limit === 1 ? "אורח" : "אורחים"}
              {!w.childrenInvited && " · האירוע מיועד למבוגרים בלבד"}
            </span>
          </div>

          {!std && w.askDietary && (
            <div className="rsvp-field">
            <fieldset data-field="diet" data-testid="diet-question">
              <legend className="rsvp-field-label">
                <Icon name="food" size={20} className="text-[var(--olive-stem)]" />
                <span>
                  {QUESTION_TEXT.diet}
                  <span className="block text-sm font-normal text-[var(--ink-soft)]">{w.dietaryRequired ? "אפשר לבחור כמה" : "לא חובה · אפשר לבחור כמה"}</span>
                </span>
              </legend>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {DIET_OPTIONS.filter((o) => o.value !== "kids" || childrenAllowed).map((o) => {
                  const noKids = o.value === "kids" && kids === 0;
                  return (
                    <button
                      key={o.value}
                      type="button"
                      role="checkbox"
                      aria-checked={f.diet.includes(o.value)}
                      aria-disabled={noKids || undefined}
                      title={noKids ? "מנות ילדים זמינות כשמגיעים ילדים" : undefined}
                      onClick={() => chooseDiet(o.value)}
                      className={`rsvp-choice rsvp-check px-3 py-3 text-center text-[0.95rem] ${o.value === "none" ? "col-span-2" : ""}`}
                      data-testid={`diet-${o.value}`}
                    >
                      <span className="rsvp-check-mark" aria-hidden>
                        <Icon name="check" size={14} />
                      </span>
                      <BidiLabel text={o.label} />
                    </button>
                  );
                })}
              </div>
              {childrenAllowed && kids === 0 && <p className="mt-2 text-sm text-[var(--ink-soft)]" data-testid="kids-meal-hint">מנות ילדים אפשר לבחור אחרי שמוסיפים ילדים</p>}
              {fieldErrors.diet && <FieldError id="diet" text={fieldErrors.diet} />}

              {specialMeals > 0 && (
                <div className="rsvp-meals mt-4" data-testid="meal-counters">
                  {MEALS.filter((m) => f.diet.includes(m.choice)).map((m) => (
                    <div key={m.field} data-field={m.field}>
                      <Stepper
                        compact
                        id={`${m.choice}-meals`}
                        label={QUESTION_TEXT[m.field]}
                        noun={`מנות ${m.label}`}
                        value={f[m.field] ?? 1}
                        min={1}
                        max={Math.min(total, mealMax(m.field, mealCounts, total, kids))}
                        onChange={(n) => set({ [m.field]: n } as Partial<FormState>)}
                        error={fieldErrors[m.field]}
                      />
                    </div>
                  ))}
                  <p className="pt-2 text-sm text-[var(--ink-soft)]" aria-live="polite" data-testid="meals-total">
                    סה״כ מנות מיוחדות: <span className="font-semibold text-[var(--primary-ink)]">{specialMeals}</span> מתוך {total} מגיעים
                  </p>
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
            </div>
          )}

          {!std && w.askTransport && (
            <div className="rsvp-field">
            <fieldset data-field="transport" data-testid="transport-question">
              <legend className="rsvp-field-label">
                <Icon name="bus" size={20} className="text-[var(--olive-stem)]" />
                <span>
                  {QUESTION_TEXT.transport}
                  {!w.transportRequired && <span className="ms-2 text-sm font-normal text-[var(--ink-soft)]">(לא חובה)</span>}
                </span>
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
            </div>
          )}
        </div>
      )}

      {f.status && w.askNotes && (
        <label className="rsvp-field mt-3 block">
          <span className="rsvp-field-label mb-2">
            <Icon name="note" size={20} className="text-[var(--olive-stem)]" />
            {f.status === "DECLINED" ? "רוצים להשאיר ברכה? (לא חובה)" : "הערות ובקשות מיוחדות (לא חובה)"}
          </span>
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
        <button type="submit" className="rsvp-btn rsvp-btn-primary w-full max-w-sm py-4 text-lg" disabled={!f.status || busy} data-testid="submit">
          {busy ? "שולחים…" : answered ? "עדכון התשובה" : "שליחת אישור הגעה"}
          {!busy && <Icon name="leaf" size={20} />}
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
