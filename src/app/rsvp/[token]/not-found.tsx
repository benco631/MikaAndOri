import { LeafDivider, OliveBranch } from "./botanical";

/** Shown for unknown, revoked and malformed links alike – the page never reveals which. */
export default function InvalidLink() {
  return (
    <main
      className="rsvp-shell flex min-h-screen items-center justify-center px-6"
      style={{ ["--bg" as string]: "#FCF8ED", ["--surface" as string]: "#E6F0D2", ["--primary" as string]: "#906340", ["--accent" as string]: "#C29A6C" }}
    >
      <div className="rsvp-fade max-w-md text-center" data-testid="invalid-link">
        <OliveBranch className="mx-auto mb-6 w-40" />
        <h1 className="font-display text-3xl text-[var(--primary)]">הקישור אינו פעיל</h1>
        <LeafDivider className="mt-3" />
        <p className="mt-5 leading-relaxed text-[var(--ink-soft)]">
          ייתכן שהקישור הוקלד באופן חלקי או שהוחלף בקישור חדש.
          <br />
          כדאי לפתוח שוב את הקישור מההודעה האחרונה שקיבלתם, או לפנות לזוג.
        </p>
      </div>
    </main>
  );
}
