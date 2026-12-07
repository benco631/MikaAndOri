import { Assistant, Frank_Ruhl_Libre } from "next/font/google";

// Self-hosted at build time: guests' browsers never contact Google.
const display = Frank_Ruhl_Libre({ subsets: ["hebrew", "latin"], variable: "--rsvp-display", display: "swap" });
const body = Assistant({ subsets: ["hebrew", "latin"], variable: "--rsvp-body", display: "swap" });

export default function RsvpLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${display.variable} ${body.variable} font-body`}>{children}</div>;
}
