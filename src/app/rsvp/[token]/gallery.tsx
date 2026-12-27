"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Expand, X } from "lucide-react";
import { fallbackSrc, lightboxSizes, srcSet, type Photo } from "@/lib/photos-shared";

/**
 * A responsive photograph: AVIF first, WebP otherwise, several widths, intrinsic size given so the
 * layout never jumps, and a tiny blurred preview until the real image arrives.
 */
export function Picture({
  photo,
  sizes,
  className = "",
  imgClassName = "",
  style,
  eager = false,
  priority = "high",
  testId,
}: {
  photo: Photo;
  sizes: string;
  className?: string;
  imgClassName?: string;
  style?: CSSProperties;
  eager?: boolean;
  /** Fetch priority of an eager photo. */
  priority?: "high" | "low";
  testId?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (ref.current?.complete) setLoaded(true); // cached images may load before hydration
  }, []);
  return (
    <picture className={className}>
      <source type="image/avif" srcSet={srcSet(photo, "avif")} sizes={sizes} />
      <source type="image/webp" srcSet={srcSet(photo, "webp")} sizes={sizes} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={ref}
        src={fallbackSrc(photo)}
        alt={photo.alt}
        width={photo.width}
        height={photo.height}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={eager ? priority : "auto"}
        onLoad={() => setLoaded(true)}
        className={`rsvp-photo ${loaded ? "is-loaded" : ""} ${imgClassName}`}
        style={{ backgroundImage: `url("${photo.placeholder}")`, ...style }}
        data-testid={testId}
      />
    </picture>
  );
}

/**
 * "רגעים שלנו": a swipeable carousel on phones, a three-column grid of even tiles on larger screens.
 * Tiles are cropped around each photo's focus point (set by the admin); the lightbox shows the whole photo.
 */
export function Gallery({ photos }: { photos: Photo[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const [current, setCurrent] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Carousel position for the dots (phones only; on desktop all photos are visible).
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const mid = el.getBoundingClientRect().left + el.clientWidth / 2;
        let best = 0;
        let dist = Infinity;
        Array.from(el.children).forEach((c, i) => {
          const r = c.getBoundingClientRect();
          const d = Math.abs(r.left + r.width / 2 - mid);
          if (d < dist) [best, dist] = [i, d];
        });
        setCurrent(best);
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  const goTo = (i: number) => {
    const child = track.current?.children[i] as HTMLElement | undefined;
    child?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  };

  return (
    <>
      <div ref={track} className="rsvp-gallery" data-testid="gallery">
        {photos.map((p, i) => (
          <button
            key={p.id}
            type="button"
            className="rsvp-gallery-item group"
            style={{ "--i": i } as CSSProperties}
            onClick={(e) => {
              opener.current = e.currentTarget;
              setOpen(i);
            }}
            aria-label={`הגדלת התמונה: ${p.alt || `תמונה ${i + 1}`}`}
            data-testid={`gallery-item-${i}`}
          >
            <Picture
              photo={p}
              sizes="(min-width: 1100px) 330px, (min-width: 768px) 31vw, 80vw"
              className="block h-full w-full"
              imgClassName="h-full w-full object-cover"
              style={{ objectPosition: `${p.focusX}% ${p.focusY}%` }}
            />
            <span className="rsvp-gallery-zoom" aria-hidden>
              <Expand size={16} strokeWidth={1.5} absoluteStrokeWidth />
            </span>
          </button>
        ))}
      </div>
      {photos.length > 1 && (
        <div className="mt-4 flex justify-center gap-1.5 md:hidden" aria-hidden>
          {photos.map((p, i) => (
            <span key={p.id} className={`rsvp-dot ${i === current ? "is-active" : ""}`} onClick={() => goTo(i)} />
          ))}
        </div>
      )}
      {open !== null && (
        <Lightbox
          photos={photos}
          index={open}
          onIndex={setOpen}
          onClose={() => {
            setOpen(null);
            opener.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}

/** Full-screen viewer: arrows, keyboard (RTL aware), swipe, Escape; focus stays inside. */
function Lightbox({ photos, index, onIndex, onClose }: { photos: Photo[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const n = photos.length;
  const next = useCallback(() => onIndex((index + 1) % n), [index, n, onIndex]);
  const prev = useCallback(() => onIndex((index - 1 + n) % n), [index, n, onIndex]);
  const photo = photos[index];

  useEffect(() => {
    closeBtn.current?.focus({ preventScroll: true });
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = before;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      // Right-to-left: the next photo is to the left.
      else if (e.key === "ArrowLeft") next();
      else if (e.key === "ArrowRight") prev();
      else if (e.key === "Tab") {
        const items = dialog.current?.querySelectorAll<HTMLElement>("button");
        if (!items?.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [next, prev, onClose]);

  // Warm the neighbours so arrows feel instant (rendered hidden, below, so the browser picks the
  // same format and size it will show).
  const neighbours = [...new Set([(index + 1) % n, (index - 1 + n) % n])].filter((i) => i !== index).map((i) => photos[i]);

  return (
    <div
      ref={dialog}
      className="rsvp-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="רגעים שלנו – תצוגה מוגדלת"
      data-testid="lightbox"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        const t = touch.current;
        touch.current = null;
        if (!t) return;
        const dx = e.changedTouches[0].clientX - t.x;
        const dy = e.changedTouches[0].clientY - t.y;
        if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy)) return;
        if (dx > 0) next();
        else prev();
      }}
    >
      <div className="rsvp-lightbox-bar">
        <span className="tabular-nums" style={{ direction: "ltr" }} data-testid="lightbox-counter" aria-live="polite">
          {index + 1} / {n}
        </span>
        <button ref={closeBtn} type="button" className="rsvp-lightbox-btn" onClick={onClose} aria-label="סגירה" data-testid="lightbox-close">
          <X size={22} strokeWidth={1.5} absoluteStrokeWidth />
        </button>
      </div>
      <figure key={photo.id} className="rsvp-lightbox-figure" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <Picture photo={photo} sizes={lightboxSizes(photo)} eager imgClassName="rsvp-lightbox-img" testId="lightbox-image" />
        {photo.alt && <figcaption className="mt-3 text-center text-sm text-[#efe6d6]">{photo.alt}</figcaption>}
      </figure>
      <div hidden aria-hidden>
        {neighbours.map((p) => (
          <Picture key={p.id} photo={p} sizes={lightboxSizes(p)} eager priority="low" />
        ))}
      </div>
      {n > 1 && (
        <>
          <button type="button" className="rsvp-lightbox-btn rsvp-lightbox-prev" onClick={prev} aria-label="התמונה הקודמת" data-testid="lightbox-prev">
            <ChevronRight size={26} strokeWidth={1.5} absoluteStrokeWidth />
          </button>
          <button type="button" className="rsvp-lightbox-btn rsvp-lightbox-next" onClick={next} aria-label="התמונה הבאה" data-testid="lightbox-next">
            <ChevronLeft size={26} strokeWidth={1.5} absoluteStrokeWidth />
          </button>
        </>
      )}
    </div>
  );
}
