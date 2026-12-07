/** Shown for unknown, revoked and malformed links alike – the page never reveals which. */
export default function InvalidLink() {
  return (
    <main className="rsvp-shell flex min-h-screen items-center justify-center px-6" style={{ ["--bg" as string]: "#FBF8F1", ["--primary" as string]: "#6B7353", ["--accent" as string]: "#B8975A" }}>
      <div className="rsvp-fade max-w-md text-center" data-testid="invalid-link">
        <div className="rsvp-ornament mx-auto mb-6" aria-hidden />
        <h1 className="font-display text-3xl text-[var(--primary)]">הקישור אינו פעיל</h1>
        <p className="mt-4 leading-relaxed text-stone-600">
          ייתכן שהקישור הוקלד באופן חלקי או שהוחלף בקישור חדש.
          <br />
          כדאי לפתוח שוב את הקישור מההודעה האחרונה שקיבלתם, או לפנות לזוג.
        </p>
      </div>
    </main>
  );
}
