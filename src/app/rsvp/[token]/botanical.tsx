/**
 * Delicate botanical decorations (inline SVG, no requests): olive branches, lavender sprigs and a
 * leaf divider. Purely decorative – hidden from assistive technology.
 */

// Leaf shape pointing along +x, 28 units long.
const LEAF = "M0 0 C7 -6.5 19 -7 28 0 C19 7 7 6.5 0 0 Z";

// Points along the branch stem (x, y, stem angle in degrees).
const STEM = "M6 64 C70 54 142 32 236 18";
const NODES: [number, number, number][] = [
  [36, 55, -10],
  [66, 49, -12],
  [98, 42, -14],
  [131, 35, -13],
  [167, 28, -12],
  [205, 22, -9],
];

export function OliveBranch({ className = "", flip = false, testId }: { className?: string; flip?: boolean; testId?: string }) {
  return (
    <svg viewBox="0 0 248 80" className={className} aria-hidden focusable="false" data-testid={testId} style={flip ? { transform: "scaleX(-1)" } : undefined}>
      <path d={STEM} fill="none" stroke="var(--olive-stem)" strokeWidth="1.4" strokeLinecap="round" />
      {NODES.map(([x, y, a], i) => (
        <g key={i}>
          <path d={LEAF} transform={`translate(${x} ${y}) rotate(${a - 42})`} fill="var(--pistachio)" opacity={i % 2 ? 0.92 : 0.78} />
          <path d={LEAF} transform={`translate(${x + 4} ${y}) rotate(${a + 34}) scale(0.92)`} fill="var(--pistachio)" opacity={i % 2 ? 0.7 : 0.88} />
        </g>
      ))}
      <path d={LEAF} transform="translate(232 19) rotate(-14) scale(0.85)" fill="var(--pistachio)" />
      <ellipse cx="82" cy="54" rx="3.6" ry="4.8" transform="rotate(-20 82 54)" fill="var(--olive-fruit)" />
      <ellipse cx="150" cy="40" rx="3.4" ry="4.6" transform="rotate(-20 150 40)" fill="var(--olive-fruit)" opacity="0.85" />
    </svg>
  );
}

// Lavender buds along the upper part of the stem.
const BUDS: [number, number, number][] = [
  [21, 12, 0],
  [17, 20, -28],
  [25, 22, 28],
  [16, 30, -30],
  [26, 32, 30],
  [17, 41, -30],
  [26, 43, 30],
  [18, 53, -28],
  [26, 55, 28],
  [19, 66, -24],
  [25, 68, 24],
];

export function LavenderSprig({ className = "", flip = false }: { className?: string; flip?: boolean }) {
  return (
    <svg viewBox="0 0 44 132" className={className} aria-hidden focusable="false" style={flip ? { transform: "scaleX(-1)" } : undefined}>
      <path d="M22 130 C21 100 23 60 21 8" fill="none" stroke="var(--olive-stem)" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M22 112 C14 104 9 96 8 86 C15 92 20 100 22 112 Z" fill="var(--pistachio)" opacity="0.85" />
      <path d="M22 100 C29 93 34 86 35 77 C28 83 24 90 22 100 Z" fill="var(--pistachio)" opacity="0.7" />
      {BUDS.map(([x, y, r], i) => (
        <ellipse key={i} cx={x} cy={y} rx="3.1" ry="4.8" transform={`rotate(${r} ${x} ${y})`} fill={i % 3 === 0 ? "var(--lavender-deep)" : "var(--lavender-mid)"} />
      ))}
    </svg>
  );
}

/** Thin caramel lines around a small sprig – the section separator. */
export function LeafDivider({ className = "" }: { className?: string }) {
  return (
    <div className={`rsvp-divider ${className}`} aria-hidden>
      <span />
      <svg viewBox="0 0 40 16" width="40" height="16" focusable="false">
        <path d="M2 8 H38" stroke="var(--caramel)" strokeWidth="1" />
        <path d={LEAF} transform="translate(20 8) rotate(-38) scale(0.42)" fill="var(--pistachio)" />
        <path d={LEAF} transform="translate(20 8) rotate(142) scale(0.42)" fill="var(--pistachio)" />
        <circle cx="20" cy="8" r="1.8" fill="var(--caramel)" />
      </svg>
      <span />
    </div>
  );
}
