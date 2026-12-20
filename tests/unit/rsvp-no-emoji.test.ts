/**
 * The public wedding website uses lucide vector icons only – no emoji in its source,
 * and texts typed by the couple in Settings are shown without emojis.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { stripEmoji } from "@/lib/rsvp/text";

const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|️/u;

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.(tsx?|css)$/.test(e.name) ? [p] : [];
  });
}

describe("stripEmoji", () => {
  it("removes emojis, joiners, variation selectors, flags and skin tones", () => {
    expect(stripEmoji("מתחתנים! 💍✨")).toBe("מתחתנים!");
    expect(stripEmoji("תודה 💛 נתראה")).toBe("תודה נתראה");
    expect(stripEmoji("❤️ אהבה")).toBe("אהבה");
    expect(stripEmoji("משפחה 👨‍👩‍👧 שלנו")).toBe("משפחה שלנו");
    expect(stripEmoji("ישראל 🇮🇱")).toBe("ישראל");
    expect(stripEmoji("לחיים 🥂!")).toBe("לחיים!");
    expect(stripEmoji("👍🏽 מעולה")).toBe("מעולה");
    expect(stripEmoji("1️⃣ ראשון")).toBe("1 ראשון");
  });

  it("keeps ordinary text, digits, punctuation and line breaks", () => {
    expect(stripEmoji("")).toBe("");
    expect(stripEmoji("מיקה ואורי")).toBe("מיקה ואורי");
    expect(stripEmoji("29.07.2027, 19:30 – גן הפקאן #1")).toBe("29.07.2027, 19:30 – גן הפקאן #1");
    expect(stripEmoji("שורה 1 🎉\nשורה 2")).toBe("שורה 1\nשורה 2");
    expect(EMOJI_RE.test(stripEmoji("🎉🎊💐 ✓ ★ ♥"))).toBe(false);
  });
});

describe("public website source", () => {
  const root = path.resolve(__dirname, "../../src");
  const publicFiles = [
    ...files(path.join(root, "app/rsvp")),
    ...files(path.join(root, "app/login")),
    path.join(root, "app/layout.tsx"),
    path.join(root, "app/globals.css"),
    ...files(path.join(root, "lib/rsvp")),
  ];

  it.each(publicFiles.map((f) => [path.relative(root, f), f]))("%s contains no emoji", (_name, file) => {
    const hits = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .map((line, i) => [i + 1, line] as const)
      .filter(([, line]) => EMOJI_RE.test(line));
    expect(hits).toEqual([]);
  });
});
