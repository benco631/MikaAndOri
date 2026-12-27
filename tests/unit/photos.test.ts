/**
 * The couple's photographs: web versions without metadata, EXIF orientation, ordering, the hero
 * choice and what the public page receives.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { processPhoto, removePhotoFiles, PHOTO_FILE_RE } from "@/lib/photos";
import { fallbackSrc, heroSizes, lightboxSizes, parsePhotos, reorder, splitHero, srcSet, widthsFor, type Photo } from "@/lib/photos-shared";
import { publicView } from "@/lib/rsvp/service";
import type { Settings } from "@/lib/settings";
import type { Guest } from "@/generated/prisma/client";

const dirs: string[] = [];
async function tmp() {
  const d = await mkdtemp(path.join(os.tmpdir(), "photos-"));
  dirs.push(d);
  return d;
}
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const photo = (id: string, width = 1600, height = 1200, alt = ""): Photo => ({
  id: id.padEnd(32, "0"),
  width,
  height,
  widths: widthsFor(width),
  alt,
  focusX: 50,
  focusY: 50,
  placeholder: "data:image/webp;base64,AA==",
});

describe("photo helpers", () => {
  it("web widths never exceed the original", () => {
    expect(widthsFor(4000)).toEqual([480, 828, 1200, 1920, 2560]);
    expect(widthsFor(1600)).toEqual([480, 828, 1200, 1600]);
    expect(widthsFor(300)).toEqual([300]);
  });

  it("parses stored photos defensively", () => {
    const a = photo("a");
    expect(parsePhotos(null)).toEqual([]);
    expect(parsePhotos([a, a, { id: "../etc/passwd" }, { ...a, id: "b".repeat(32), width: -1 }])).toEqual([a]);
  });

  it("keeps an optional desktop focus point next to the mobile one", () => {
    const withDesktop = { ...photo("a"), desktopFocusX: 44, desktopFocusY: 37 };
    expect(parsePhotos([withDesktop])).toEqual([withDesktop]);
    expect(parsePhotos([photo("a")])[0].desktopFocusY).toBeUndefined();
    expect(parsePhotos([{ ...photo("a"), desktopFocusY: 140 }])).toEqual([]);
  });

  it("hero: the chosen photo, else the first landscape one; the gallery holds the rest in order", () => {
    const portrait = photo("c", 900, 1200);
    const land1 = photo("d1");
    const land2 = photo("d2");
    expect(splitHero([portrait, land1, land2], "")).toEqual({ hero: land1, gallery: [portrait, land2] });
    expect(splitHero([portrait, land1, land2], land2.id)).toEqual({ hero: land2, gallery: [portrait, land1] });
    expect(splitHero([portrait], "missing").hero).toBe(portrait);
    expect(splitHero([], "")).toEqual({ hero: null, gallery: [] });
  });

  it("reorders by ids and keeps unknown/missing ones safe", () => {
    const [a, b, c] = [photo("a"), photo("b"), photo("c")];
    expect(reorder([a, b, c], [c.id, a.id]).map((p) => p.id)).toEqual([c.id, a.id, b.id]);
    expect(reorder([a, b], ["f".repeat(32), b.id]).map((p) => p.id)).toEqual([b.id, a.id]);
  });

  it("builds AVIF/WebP srcsets served by /api/media", () => {
    const p = photo("a", 1300, 900);
    expect(srcSet(p, "avif")).toBe(`/api/media/${p.id}-480.avif 480w, /api/media/${p.id}-828.avif 828w, /api/media/${p.id}-1200.avif 1200w, /api/media/${p.id}-1300.avif 1300w`);
    expect(fallbackSrc(p)).toBe(`/api/media/${p.id}-1200.webp`);
    for (const w of p.widths) expect(PHOTO_FILE_RE.test(`${p.id}-${w}.webp`)).toBe(true);
  });
});

describe("processPhoto", () => {
  it("writes metadata-free AVIF/WebP versions, applies EXIF orientation and keeps the original", async () => {
    const dir = await tmp();
    // A 1000×600 JPEG with camera metadata and "rotate 90°" orientation → displayed 600×1000.
    const input = await sharp({ create: { width: 1000, height: 600, channels: 3, background: "#a6b47c" } })
      .jpeg()
      .withExif({ IFD0: { Copyright: "private", ImageDescription: "secret place", Make: "Phone" } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(input).metadata()).exif).toBeTruthy();

    const p = await processPhoto(input, { alt: "  טיול  ", dir });
    expect(p).toMatchObject({ width: 600, height: 1000, widths: [480, 600], alt: "טיול", focusX: 50, focusY: 50 });
    expect(p.placeholder).toMatch(/^data:image\/webp;base64,/);

    const files = (await readdir(dir)).sort();
    expect(files).toEqual([`${p.id}-480.avif`, `${p.id}-480.webp`, `${p.id}-600.avif`, `${p.id}-600.webp`, "originals"]);
    for (const f of files.filter((n) => n !== "originals")) {
      const m = await sharp(await readFile(path.join(dir, f))).metadata(); // a buffer: no file handle kept open
      expect(m.exif).toBeUndefined();
      expect(m.xmp).toBeUndefined();
      expect(m.orientation ?? 1).toBe(1);
      expect(m.height! > m.width!).toBe(true); // upright
    }
    // The original is preserved byte for byte (private; never served).
    expect(await readdir(path.join(dir, "originals"))).toEqual([`${p.id}.jpg`]);

    await removePhotoFiles(p.id, dir);
    expect(await readdir(dir)).toEqual(["originals"]);
    expect(await readdir(path.join(dir, "originals"))).toEqual([]);
  });

  it("rejects files that are not images, and tiny images", async () => {
    const dir = await tmp();
    await expect(processPhoto(Buffer.from("<html>not an image</html>"), { dir })).rejects.toThrow("הקובץ אינו תמונה תקינה");
    const tiny = await sharp({ create: { width: 80, height: 80, channels: 3, background: "#fff" } }).png().toBuffer();
    await expect(processPhoto(tiny, { dir })).rejects.toThrow("קטנה מדי");
    expect((await readdir(dir)).filter((n) => n !== "originals")).toEqual([]);
  });
});

describe("public view", () => {
  const settings = {
    brideName: "מיקה",
    groomName: "אורי",
    weddingDate: "2027-07-29",
    weddingTime: "",
    venueName: "גן הפקאן",
    venueAddress: "",
    rsvpDeadline: "",
    childrenInvited: true,
    publicRsvpEnabled: true,
    rsvpPhase: "RSVP",
    reminderSchedule: [],
    websiteGreeting: "",
    photos: [photo("c", 900, 1200, "רגע 🌿 שלנו"), photo("e", 1600, 1200, "ראשית"), { broken: true }],
    heroPhotoId: "",
  } as unknown as Settings;
  const guest = { fullName: "רותם כהן", maxGuests: 2, rsvpStatus: "PENDING", dietChoices: [] } as unknown as Guest;

  it("gets the hero photo, the gallery (emoji-free alt texts) and the short date", () => {
    const w = publicView(guest, settings).wedding;
    expect(w.heroPhoto?.id).toBe(photo("e").id);
    expect(w.gallery.map((p) => p.id)).toEqual([photo("c").id]);
    expect(w.gallery[0].alt).toBe("רגע שלנו");
    expect(w.dateShort).toBe("29.07.2027");
  });

  it("works without photos", () => {
    const w = publicView(guest, { ...settings, photos: [] } as Settings).wedding;
    expect(w.heroPhoto).toBeNull();
    expect(w.gallery).toEqual([]);
  });
});

describe("sizes hints", () => {
  it("asks for the width the hero is really drawn at, not the screen width", () => {
    const s = heroSizes({ width: 2560, height: 1920 });
    expect(s).toContain("(min-width: 768px)");
    expect(s).toContain("clamp(560px, 82vh, 780px) * 1.3333");
    expect(s.match(/max\(100vw/g)).toHaveLength(2); // never less than the screen
  });
  it("limits the lightbox by height for portrait photos", () => {
    expect(lightboxSizes({ width: 1920, height: 2560 })).toBe("min(94vw, calc(80vh * 0.7500))");
  });
});
