/**
 * The public RSVP website (default guest flow) on desktop and mobile, and the admin tools
 * around it. Runs after rsvp.spec.ts and switches the shared test database to the website flow.
 */
import { test, expect, devices, type Page } from "@playwright/test";
import "dotenv/config";
import pg from "pg";
import ExcelJS from "exceljs";
import sharp from "sharp";

test.describe.configure({ mode: "serial" });

const DB = process.env.TEST_DATABASE_URL || "postgresql://wedding:wedding_dev_password@localhost:5433/wedding_rsvp_test";
const T_DESKTOP = "e2eDesktopToken0123456789abcdefghijklmnopqrs";
const T_MOBILE = "e2eMobileToken0123456789abcdefghijklmnopqrst";
const T_ADMIN = "e2eAdminToken0123456789abcdefghijklmnopqrstu";

async function sql(text: string, params: unknown[] = []) {
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  try {
    return await c.query(text, params);
  } finally {
    await c.end();
  }
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("סיסמה").fill("e2e-admin-password");
  await page.getByRole("button", { name: "כניסה" }).click();
  await expect(page.getByRole("heading", { name: "לוח בקרה" })).toBeVisible();
}

async function noHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll).toBeLessThanOrEqual(client + 1);
}

/** Synthetic test photographs (never the couple's real photos), with camera metadata to be stripped. */
async function testPhoto(width: number, height: number, color: string) {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .jpeg()
    .withExif({ IFD0: { Copyright: "e2e", ImageDescription: "secret location", Make: "TestCam" } })
    .toBuffer();
}

test.beforeAll(async ({ playwright }) => {
  // The real wedding details, as applied by the migration (no time / address invented).
  await sql(
    `UPDATE "WeddingSettings" SET "guestFlow" = 'website', "rsvpPhase" = 'RSVP', "publicRsvpEnabled" = true,
       "brideName" = 'מיקה', "groomName" = 'אורי', "weddingDate" = '2027-07-29', "weddingTime" = '', "venueName" = 'גן הפקאן',
       "venueAddress" = '', "rsvpDeadline" = '2027-06-01', "askDietary" = true, "dietaryRequired" = false,
       "askTransport" = true, "transportRequired" = true, "showCountdown" = true WHERE id = 1`,
  );
  const guests: [string, string, string, number][] = [
    ["רותם אורחת", "+972541000001", T_DESKTOP, 4],
    ["עומר נייד", "+972541000002", T_MOBILE, 3],
    ["שירה מנהלת", "+972541000003", T_ADMIN, 2],
  ];
  for (const [name, phone, token, max] of guests) {
    await sql(
      `INSERT INTO "Guest" (id, "fullName", phone, "consentStatus", "maxGuests", "rsvpToken", "updatedAt")
       VALUES (gen_random_uuid()::text, $1, $2, 'GRANTED', $3, $4, now())`,
      [name, phone, max, token],
    );
  }
  // Photos go through the real admin upload API (into the test server's own PHOTO_DIR).
  await sql(`UPDATE "WeddingSettings" SET photos = '[]', "heroPhotoId" = '' WHERE id = 1`);
  const api = await playwright.request.newContext({ baseURL: "http://localhost:3100" });
  expect((await api.post("/api/auth/login", { data: { password: "e2e-admin-password" } })).ok()).toBe(true);
  const uploads: [string, number, number, string][] = [
    ["portrait.jpg", 900, 1300, "#a6b47c"],
    ["hero.jpg", 1600, 1000, "#c29a6c"],
    ["landscape.jpg", 1400, 1000, "#906340"],
  ];
  for (const [name, w, h, color] of uploads) {
    const res = await api.post("/api/photos", { multipart: { file: { name, mimeType: "image/jpeg", buffer: await testPhoto(w, h, color) }, alt: name.replace(".jpg", "") } });
    expect(res.ok(), await res.text()).toBe(true);
  }
  await api.dispose();
});

const ORDER = ["topnav", "hero", "countdown", "rsvp", "gallery", "details", "actions", "footer"];

/** The public website uses vector icons only: no emoji anywhere in the rendered text or title. */
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\uFE0F/u;
async function noEmoji(page: Page) {
  const { text, title } = await page.evaluate(() => ({ text: document.body.innerText, title: document.title }));
  expect(text.match(EMOJI_RE)?.[0] ?? null).toBeNull();
  expect(title.match(EMOJI_RE)?.[0] ?? null).toBeNull();
}

async function sectionOrder(page: Page) {
  return page.$$eval("[data-section]", (els) => els.map((e) => e.getAttribute("data-section")));
}

test.describe("guest website – desktop", () => {
  test("unknown and malformed links show a generic page", async ({ page }) => {
    for (const path of ["/rsvp/" + "f".repeat(64), "/rsvp/abc", "/rsvp/preview"]) {
      const res = await page.goto(path);
      expect(res?.status()).toBe(404);
      await expect(page.getByTestId("invalid-link")).toBeVisible();
      await expect(page.locator("body")).not.toContainText("רותם");
      await noEmoji(page);
    }
  });

  test("wedding details, section order and a live countdown", async ({ page }) => {
    const res = await page.goto(`/rsvp/${T_DESKTOP}`);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("couple")).toContainText("מיקה");
    await expect(page.getByTestId("couple")).toContainText("אורי");
    await expect(page).toHaveTitle(/מיקה ואורי/);
    await expect(page.getByTestId("wedding-date")).toContainText("29.07.2027");
    await expect(page.getByTestId("wedding-date")).toContainText("יום חמישי");
    await expect(page.getByTestId("wedding-time")).toHaveCount(0); // not set yet – nothing invented
    await expect(page.getByTestId("venue-name")).toHaveText("גן הפקאן");
    await expect(page.getByTestId("greeting")).toContainText("רותם");
    await expect(page.locator("body")).not.toContainText("541000001");

    // nav · hero photo · countdown · RSVP · gallery · details · navigation/calendar · footer
    expect(await sectionOrder(page)).toEqual(ORDER);
    await expect(page.getByTestId("hero-date")).toHaveText(/29\.07\.2027/);
    await expect(page.getByTestId("nav-waze")).toHaveAttribute("href", /waze\.com.*%D7%92%D7%9F/); // searches "גן הפקאן"
    await expect(page.getByTestId("nav-google")).toHaveAttribute("href", /google\./);
    await expect(page.getByTestId("add-calendar")).toBeVisible();
    await noEmoji(page);
    await expect(page.locator("svg.lucide").first()).toBeVisible(); // vector icons instead

    // Countdown: matches the server-computed instant (29.7.2027 00:00 Asia/Jerusalem) and ticks every second.
    const cd = page.getByTestId("countdown");
    await expect(cd).toHaveAttribute("data-target", "2027-07-28T21:00:00.000Z");
    const read = async () => {
      const [d, h, m, s] = await Promise.all(["days", "hours", "minutes", "seconds"].map((k) => page.getByTestId(`countdown-${k}`).innerText()));
      return { remaining: ((+d * 24 + +h) * 60 + +m) * 60 + +s, at: Date.now() };
    };
    await expect(page.getByTestId("countdown-seconds")).not.toHaveText("–");
    const a = await read();
    const expected = Math.ceil((Date.parse("2027-07-28T21:00:00.000Z") - a.at) / 1000);
    expect(Math.abs(a.remaining - expected)).toBeLessThanOrEqual(2);
    await page.waitForTimeout(2200);
    const b = await read();
    expect(a.remaining - b.remaining).toBeGreaterThanOrEqual(2);
    expect(a.remaining - b.remaining).toBeLessThanOrEqual(3);
    // After a refresh it continues from the right value
    await page.reload();
    await expect(page.getByTestId("countdown-seconds")).not.toHaveText("–");
    const c = await read();
    expect(Math.abs(c.remaining - Math.ceil((Date.parse("2027-07-28T21:00:00.000Z") - c.at) / 1000))).toBeLessThanOrEqual(2);
  });

  test("multiple-choice questionnaire with conditional mandatory fields, then update", async ({ page }) => {
    await page.goto(`/rsvp/${T_DESKTOP}`);
    await page.getByTestId("choice-CONFIRMED").click();
    // Counters start at 1 adult / 0 children; minus is off at the minimum
    await expect(page.getByTestId("adults-value")).toHaveText("1");
    await expect(page.getByTestId("adults-minus")).toBeDisabled();
    await expect(page.getByTestId("children-value")).toHaveText("0");
    await expect(page.getByTestId("children-minus")).toBeDisabled();
    await expect(page.getByTestId("total")).toHaveText("1");
    // No children yet: no children's meals
    await expect(page.getByTestId("diet-kids")).toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("diet-kids").click({ force: true }); // a tap does nothing
    await expect(page.getByTestId("diet-kids")).toHaveAttribute("aria-checked", "false");
    // Independent counters: 10 adults do not take room from the children (the invitation says 4)
    for (let i = 0; i < 9; i++) await page.getByTestId("adults-plus").click();
    await expect(page.getByTestId("adults-value")).toHaveText("10");
    await expect(page.getByTestId("adults-plus")).toBeDisabled();
    await expect(page.getByTestId("children-plus")).toBeEnabled();
    // The keyboard works on the value too
    await page.getByTestId("children-value").press("End");
    await expect(page.getByTestId("children-value")).toHaveText("10");
    await expect(page.getByTestId("children-plus")).toBeDisabled();
    await expect(page.getByTestId("total")).toHaveText("20");
    await page.getByTestId("children-value").press("Home");
    await page.getByTestId("children-plus").click();
    await expect(page.getByTestId("children-value")).toHaveText("1");
    await page.getByTestId("adults-value").press("Home");
    await page.getByTestId("adults-plus").click();
    await page.getByTestId("adults-plus").click();
    await expect(page.getByTestId("adults-value")).toHaveText("3");
    await expect(page.getByTestId("total")).toHaveText("4");

    // Diet: "none" is exclusive
    await page.getByTestId("diet-vegan").click();
    await page.getByTestId("diet-none").click();
    await expect(page.getByTestId("diet-vegan")).toHaveAttribute("aria-checked", "false");
    await page.getByTestId("diet-vegetarian").click();
    await expect(page.getByTestId("diet-none")).toHaveAttribute("aria-checked", "false");
    // A chosen meal gets a counter starting at 1
    await expect(page.getByTestId("vegetarian-meals-value")).toHaveText("1");
    await page.getByTestId("vegetarian-meals-plus").click();
    // Children's meals: at most the number of children (1)
    await page.getByTestId("diet-kids").click();
    await expect(page.getByTestId("kids-meals-value")).toHaveText("1");
    await expect(page.getByTestId("kids-meals-plus")).toBeDisabled();
    await expect(page.getByTestId("meals-total")).toContainText("3 מתוך 4");
    // Special meals never exceed the people coming: 2 + 1 of 4 leaves room for one more
    await page.getByTestId("vegetarian-meals-plus").click();
    await expect(page.getByTestId("vegetarian-meals-plus")).toBeDisabled();
    await page.getByTestId("vegetarian-meals-minus").click();
    await expect(page.getByTestId("vegetarian-meals-value")).toHaveText("2");
    // Allergy: details become mandatory
    await expect(page.getByTestId("allergy-details")).toHaveCount(0);
    await page.getByTestId("diet-allergy").click();
    await expect(page.getByTestId("allergy-details")).toBeVisible();
    // Transport: "yes" asks where from (mandatory)
    await expect(page.getByTestId("transport-pickup")).toHaveCount(0);
    await page.getByTestId("transport-yes").click();
    await expect(page.getByTestId("transport-pickup")).toBeVisible();

    let posted = 0;
    page.on("request", (r) => r.method() === "POST" && r.url().includes("/api/rsvp/") && posted++);
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("error-allergy")).toBeVisible();
    await expect(page.getByTestId("error-pickup")).toBeVisible();
    expect(posted).toBe(0); // blocked in the browser
    await noEmoji(page);
    await page.getByTestId("allergy-details").fill("בוטנים");
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("error-pickup")).toBeVisible();
    expect(posted).toBe(0);
    await page.getByTestId("transport-pickup").fill("חיפה");
    await page.getByTestId("message").fill("מזל טוב!");
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    await expect(page.getByTestId("answer-summary")).toContainText("סה״כ 4");
    await expect(page.getByTestId("summary-diet")).toContainText("צמחוני (2 מנות)");
    await expect(page.getByTestId("summary-diet")).toContainText("מנות ילדים (1 מנה)");
    await expect(page.getByTestId("summary-diet")).toContainText("בוטנים");
    await expect(page.getByTestId("summary-transport")).toContainText("חיפה");
    await noEmoji(page);
    let { rows } = await sql(
      `SELECT "rsvpStatus", adults, children, "dietChoices", "vegetarianMeals", "kidsMeals", "allergyDetails", "needsTransport", "transportPickup" FROM "Guest" WHERE "rsvpToken" = $1`,
      [T_DESKTOP],
    );
    expect(rows[0]).toMatchObject({
      rsvpStatus: "CONFIRMED",
      adults: 3,
      children: 1,
      dietChoices: ["vegetarian", "kids", "allergy"],
      vegetarianMeals: 2,
      kidsMeals: 1,
      allergyDetails: "בוטנים",
      needsTransport: true,
      transportPickup: "חיפה",
    });

    // Reload: the saved answer is shown and pre-filled for editing
    await page.reload();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    await page.getByTestId("edit-answer").click();
    await expect(page.getByTestId("adults-value")).toHaveText("3");
    await expect(page.getByTestId("children-value")).toHaveText("1");
    await expect(page.getByTestId("kids-meals-value")).toHaveText("1");
    await expect(page.getByTestId("diet-allergy")).toHaveAttribute("aria-checked", "true");
    // Fewer children: no children left, so the children's meal goes too
    await page.getByTestId("children-minus").click();
    await expect(page.getByTestId("diet-kids")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("kids-meals-stepper")).toHaveCount(0);
    await page.getByTestId("children-plus").click();
    await expect(page.getByTestId("allergy-details")).toHaveValue("בוטנים");
    await expect(page.getByTestId("transport-pickup")).toHaveValue("חיפה");
    await page.getByTestId("transport-no").click();
    await expect(page.getByTestId("transport-pickup")).toHaveCount(0);
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("summary-transport")).toContainText("לא צריכים");
    ({ rows } = await sql(`SELECT "needsTransport", "transportPickup", "rsvpSubmissionCount", "dietChoices", "kidsMeals" FROM "Guest" WHERE "rsvpToken" = $1`, [T_DESKTOP]));
    expect(rows[0]).toMatchObject({ needsTransport: false, transportPickup: null, rsvpSubmissionCount: 2, dietChoices: ["vegetarian", "allergy"], kidsMeals: null });
  });

  test("not attending hides attendee, diet and transport questions", async ({ page }) => {
    await page.goto(`/rsvp/${T_DESKTOP}`);
    await page.getByTestId("edit-answer").click();
    await expect(page.getByTestId("attending-questions")).toBeVisible();
    await page.getByTestId("choice-DECLINED").click();
    for (const id of ["attending-questions", "adults-stepper", "diet-question", "transport-question"]) await expect(page.getByTestId(id)).toHaveCount(0);
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    await noEmoji(page);
    const { rows } = await sql(`SELECT "rsvpStatus", adults, "dietChoices", "needsTransport" FROM "Guest" WHERE "rsvpToken" = $1`, [T_DESKTOP]);
    expect(rows[0]).toMatchObject({ rsvpStatus: "DECLINED", adults: 0, dietChoices: [], needsTransport: null });
  });

  test("hero photograph, gallery and lightbox", async ({ page, request }) => {
    await page.goto(`/rsvp/${T_DESKTOP}`);
    const hero = page.getByTestId("hero-photo");
    await expect(hero).toHaveAttribute("alt", "hero"); // first landscape photo becomes the hero
    await expect(hero).toHaveAttribute("fetchpriority", "high");
    await expect.poll(() => hero.evaluate((i: HTMLImageElement) => i.currentSrc)).toMatch(/-\d+\.avif$/);
    // Nothing is cut: the hero text sits over the photo, the names and date are readable
    await expect(page.getByTestId("couple")).toBeVisible();
    // The title is centred horizontally and stays in the upper part, above the couple
    const heroBox = (await page.getByTestId("section-hero").boundingBox())!;
    for (const id of ["couple", "hero-date"]) {
      // Measure the rendered text itself, not its full-width block
      const center = await page.getByTestId(id).evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const b = r.getBoundingClientRect();
        return b.x + b.width / 2;
      });
      expect(Math.abs(center - (heroBox.x + heroBox.width / 2))).toBeLessThan(4);
    }
    const dateBox = (await page.getByTestId("hero-date").boundingBox())!;
    expect(dateBox.y + dateBox.height).toBeLessThan(heroBox.y + heroBox.height * 0.45);

    // Web versions: AVIF, cached for good, no camera metadata; originals are never served
    const src = await hero.evaluate((i: HTMLImageElement) => i.currentSrc);
    const res = await request.get(src);
    expect(res.headers()["content-type"]).toBe("image/avif");
    expect(res.headers()["cache-control"]).toContain("immutable");
    const meta = await sharp(await res.body()).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    const id = /\/api\/media\/([a-f0-9]{32})-/.exec(src)![1];
    for (const path of [`/api/media/${id}.jpg`, `/api/media/originals%2F${id}.jpg`, `/api/media/${id}-9999.avif`]) expect((await request.get(path)).status()).toBe(404);

    // Sticky navigation to the gallery
    await page.getByTestId("navlink-gallery").click();
    await expect(page.getByTestId("section-gallery")).toBeInViewport();
    await expect(page.getByTestId("topnav")).toBeInViewport(); // sticky

    // Menu button: opens the section links plus navigation/calendar, closes with Escape
    await page.getByTestId("menu-button").click();
    await expect(page.getByTestId("menu-button")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("site-menu").getByRole("link")).toHaveText(["אישורי הגעה", "פרטים חשובים", "גלריה", "ניווט ב-Waze", "Google Maps", "הוספה ליומן"]);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("site-menu")).toHaveCount(0);
    const items = page.getByTestId("gallery").getByRole("button");
    await expect(items).toHaveCount(2);
    // Lazy, responsive, even 4:3 tiles cropped around the focus point (the lightbox shows the whole photo)
    const img = items.first().locator("img");
    await expect(img).toHaveAttribute("loading", "lazy");
    const ratio = await items.first().evaluate((el) => el.getBoundingClientRect().width / el.getBoundingClientRect().height);
    expect(ratio).toBeCloseTo(4 / 3, 1);
    await expect(img).toHaveCSS("object-fit", "cover");

    // Lightbox: buttons, keyboard (RTL: ArrowLeft = next), Escape, focus returns
    await items.first().click();
    const box = page.getByTestId("lightbox");
    await expect(box).toBeVisible();
    await expect(page.getByTestId("lightbox-counter")).toHaveText("1 / 2");
    await expect(page.getByTestId("lightbox-close")).toBeFocused();
    // The next photo is fetched ahead in the format that will be shown, never a second time as WebP
    await expect.poll(() => box.locator("[hidden] img").first().evaluate((i: HTMLImageElement) => i.currentSrc)).toMatch(/\.avif$/);
    const webp = await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => r.name.endsWith(".webp")).length);
    expect(webp).toBe(0);
    await page.getByTestId("lightbox-next").click();
    await expect(page.getByTestId("lightbox-counter")).toHaveText("2 / 2");
    await expect(page.getByTestId("lightbox-image")).toHaveAttribute("alt", "landscape");
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("lightbox-counter")).toHaveText("1 / 2");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("lightbox-counter")).toHaveText("2 / 2");
    await page.getByTestId("lightbox-prev").click();
    await expect(page.getByTestId("lightbox-counter")).toHaveText("1 / 2");
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(items.first()).toBeFocused();
    await noEmoji(page);
  });

  test("calendar file downloads", async ({ request }) => {
    const res = await request.get(`/rsvp/${T_DESKTOP}/calendar`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/calendar");
    const ics = await res.text();
    expect(ics).toContain("DTSTART;VALUE=DATE:20270729");
    expect(ics).toContain("גן הפקאן");
  });
});

test.describe("guest website – mobile", () => {
  const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 13"];
  test.use(iphone);

  test("mobile RTL layout, order, limits and an undecided answer", async ({ page }) => {
    await page.goto(`/rsvp/${T_MOBILE}`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("greeting")).toContainText("עומר");
    expect(await sectionOrder(page)).toEqual(ORDER);
    await expect(page.getByTestId("countdown-seconds")).not.toHaveText("–");
    await noHorizontalOverflow(page);
    await page.getByTestId("choice-CONFIRMED").click();
    // The invitation says 3, but it no longer limits the answer
    for (let i = 0; i < 3; i++) await page.getByTestId("adults-plus").click();
    await page.getByTestId("children-plus").click();
    await expect(page.getByTestId("total")).toHaveText("5");
    await expect(page.getByTestId("adults-plus")).toBeEnabled();
    await expect(page.getByTestId("children-plus")).toBeEnabled();
    await expect(page.getByTestId("limit-note")).toContainText("עד 10 מבוגרים ו-10 ילדים");
    // Tap targets are at least 44px
    for (const id of ["adults-minus", "adults-plus", "children-plus"]) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    await page.getByTestId("diet-allergy").click();
    await expect(page.getByTestId("allergy-details")).toBeVisible();
    await noHorizontalOverflow(page);
    await noEmoji(page);
    await page.getByTestId("choice-UNDECIDED").click();
    await expect(page.getByTestId("adults-stepper")).toHaveCount(0);
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    await noHorizontalOverflow(page);
    await noEmoji(page);
    const { rows } = await sql(`SELECT "rsvpStatus", adults FROM "Guest" WHERE "rsvpToken" = $1`, [T_MOBILE]);
    expect(rows[0]).toMatchObject({ rsvpStatus: "UNDECIDED", adults: null });
  });

  test("confirm from the phone", async ({ page }) => {
    await page.goto(`/rsvp/${T_MOBILE}`);
    await page.getByTestId("edit-answer").click();
    await page.getByTestId("choice-CONFIRMED").click();
    await page.getByTestId("adults-plus").click();
    await page.getByTestId("children-plus").click();
    await page.getByTestId("diet-vegan").click();
    await expect(page.getByTestId("vegan-meals-value")).toHaveText("1");
    await page.getByTestId("diet-kids").click();
    await page.getByTestId("transport-yes").click();
    await page.getByTestId("transport-pickup").fill("תל אביב");
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation-title")).toBeVisible();
    await expect(page.getByTestId("answer-summary")).toContainText("סה״כ 3");
    await noHorizontalOverflow(page);
    await noEmoji(page);
  });

  test("mobile: swipeable gallery and full-screen photos", async ({ page }) => {
    await page.goto(`/rsvp/${T_MOBILE}`);
    await expect(page.getByTestId("hero-photo")).toBeVisible();
    // The hero names and date stay above the middle of the photo (where the faces are)
    const date = await page.getByTestId("hero-date").boundingBox();
    const heroBox = await page.getByTestId("section-hero").boundingBox();
    expect(date!.y + date!.height).toBeLessThan(heroBox!.y + heroBox!.height * 0.45);
    // Sharp on phones: the hero is drawn wider than the screen, so a larger version is requested
    const sharpness = await page.getByTestId("hero-photo").evaluate((i: HTMLImageElement) => {
      const drawn = Math.max(i.clientWidth, (i.clientHeight * Number(i.getAttribute("width"))) / Number(i.getAttribute("height")));
      const file = Number(/-(\d+)\.\w+$/.exec(i.currentSrc)![1]);
      return file / Math.min(drawn * devicePixelRatio, Number(i.getAttribute("width")));
    });
    expect(sharpness).toBeGreaterThanOrEqual(1);
    // Botanical decorations never cover text
    const overlaps = await page.evaluate(() => {
      const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const textRect = (el: Element) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        return r.getBoundingClientRect();
      };
      const pairs: [string, string][] = [
        ["deco-countdown", "#countdown-title"],
        ["deco-countdown", '[data-testid="countdown"]'],
        ["deco-rsvp", '[data-testid="greeting"]'],
        ["deco-rsvp", "#rsvp-title"],
      ];
      return pairs.filter(([d, t]) => hit(document.querySelector(`[data-testid="${d}"]`)!.getBoundingClientRect(), textRect(document.querySelector(t)!))).map((p) => p.join(" over "));
    });
    expect(overlaps).toEqual([]);
    const track = page.getByTestId("gallery");
    await track.scrollIntoViewIfNeeded();
    const { scroll, client, snap } = await track.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, snap: getComputedStyle(el).scrollSnapType }));
    expect(scroll).toBeGreaterThan(client); // a horizontal carousel…
    expect(snap).toContain("x");
    await noHorizontalOverflow(page); // …that never makes the page itself scroll sideways
    await page.getByTestId("gallery-item-1").tap();
    await expect(page.getByTestId("lightbox")).toBeVisible();
    await expect(page.getByTestId("lightbox-counter")).toHaveText("2 / 2");
    const next = await page.getByTestId("lightbox-next").boundingBox();
    expect(next!.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId("lightbox-next").tap();
    await expect(page.getByTestId("lightbox-counter")).toHaveText("1 / 2");
    await page.getByTestId("lightbox-close").tap();
    await expect(page.getByTestId("lightbox")).toHaveCount(0);
  });

  test("texts typed in Settings are shown without emojis", async ({ page }) => {
    await sql(
      `UPDATE "WeddingSettings" SET "websiteHeadline" = $1, "websiteGreeting" = $2, "thankYouAttending" = $3 WHERE id = 1`,
      ["מתחתנים! 💍✨", "{name}, נשמח לראותך 🥂", "תודה! 💛 נתראה"],
    );
    try {
      await page.goto(`/rsvp/${T_MOBILE}`);
      await expect(page.getByTestId("greeting")).toContainText("נשמח לראותך");
      await noEmoji(page);
      await expect(page.getByTestId("confirmation")).toBeVisible();
      await noHorizontalOverflow(page);
    } finally {
      await sql(`UPDATE "WeddingSettings" SET "websiteHeadline" = '', "websiteGreeting" = '', "thankYouAttending" = '' WHERE id = 1`);
    }
  });
});

test.describe("admin tools for the website", () => {
  test("preview needs a login and is never recorded as an open", async ({ page }) => {
    await login(page);
    await page.goto("/rsvp/preview");
    await expect(page.getByTestId("admin-banner")).toBeVisible();
    await page.goto(`/rsvp/${T_ADMIN}`);
    await expect(page.getByTestId("admin-banner")).toBeVisible();
    const { rows } = await sql(`SELECT "linkFirstOpenedAt" FROM "Guest" WHERE "rsvpToken" = $1`, [T_ADMIN]);
    expect(rows[0].linkFirstOpenedAt).toBeNull();
  });

  test("guest page: copy, regenerate and revoke the personal link", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await login(page);
    await page.goto("/guests");
    await page.getByRole("link", { name: "שירה מנהלת", exact: true }).click();
    await expect(page.getByTestId("guest-link")).toContainText(`/rsvp/${T_ADMIN}`);
    await page.getByTestId("copy-link").click();
    await expect(page.getByText("הקישור הועתק")).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await page.getByTestId("regenerate-link").click();
    await expect(page.getByText("נוצר קישור חדש")).toBeVisible();
    const fresh = (await page.getByTestId("guest-link").textContent())!.trim();
    expect(fresh).not.toContain(T_ADMIN);
    const newToken = fresh.split("/rsvp/")[1];

    const anon = await context.browser()!.newContext();
    const guestPage = await anon.newPage();
    expect((await guestPage.goto(`http://localhost:3100/rsvp/${T_ADMIN}`))?.status()).toBe(404);
    expect((await guestPage.goto(`http://localhost:3100/rsvp/${newToken}`))?.status()).toBe(200);
    await expect(guestPage.getByTestId("greeting")).toContainText("שירה");

    page.once("dialog", (d) => d.accept());
    await page.getByTestId("revoke-link").click();
    await expect(page.getByText("הקישור בוטל").first()).toBeVisible();
    expect((await guestPage.goto(`http://localhost:3100/rsvp/${newToken}`))?.status()).toBe(404);
    await anon.close();
  });

  test("guest page shows the website answer", async ({ page }) => {
    await login(page);
    await page.goto("/guests");
    await page.getByRole("link", { name: "עומר נייד", exact: true }).click();
    await expect(page.getByTestId("last-submitted")).toContainText("2 שליחות");
    await expect(page.getByTestId("responses")).toContainText("לא בטוח/ה");
    await expect(page.getByTestId("guest-diet")).toContainText("טבעוני (1 מנה)");
    await expect(page.getByTestId("guest-transport")).toContainText("תל אביב");
  });

  test("campaign: send a Save the Date to one guest (simulator) and see it in history", async ({ page }) => {
    await login(page);
    await page.goto("/campaigns");
    await page.getByTestId("kind-SAVE_THE_DATE").click();
    await expect(page.getByTestId("template-preview")).toContainText("{{4}}"); // link placeholder
    const list = page.getByTestId("audience-list");
    await expect(list.getByLabel("בחירת רותם אורחת")).toBeChecked(); // eligible guests are pre-selected
    await expect(list.getByLabel("בחירת שירה מנהלת")).toBeDisabled(); // link revoked → cannot be selected
    await page.getByRole("button", { name: "ניקוי" }).click();
    await expect(page.getByTestId("audience-selected")).toHaveText("0");
    await page.getByTestId("audience-list").getByLabel("בחירת רותם אורחת").check();
    await expect(page.getByTestId("audience-selected")).toHaveText("1");
    page.once("dialog", (d) => d.accept());
    await page.getByTestId("campaign-send").click();
    await expect(page.getByText("נכנסו לתור: 1")).toBeVisible();
    await expect(page.getByTestId("campaign-table")).toContainText("שמרו את התאריך");
  });

  test("dashboard shows website statistics", async ({ page }) => {
    await login(page);
    await expect(page.getByTestId("website-stats")).toBeVisible();
    await expect(page.getByTestId("stat-answered-online")).toHaveText("2");
    await expect(page.getByTestId("stat-opened")).toHaveText("3"); // incl. the anonymous visit to the regenerated link
    await expect(page.getByTestId("std-stats")).toBeVisible();
    await expect(page.getByTestId("stat-vegan-meals")).toHaveText("1");
    await expect(page.getByTestId("stat-vegetarian-meals")).toHaveText("0"); // the desktop guest declined
    await expect(page.getByTestId("stat-kids-meals")).toHaveText("1");
    await expect(page.getByTestId("stat-transport-guests")).toHaveText("1");
    await expect(page.getByTestId("stat-transport-people")).toHaveText("3");
    await expect(page.getByTestId("pickup-table")).toContainText("תל אביב");
  });

  test("guest list: requirement filter, badges and export columns", async ({ page }) => {
    await login(page);
    await page.goto("/guests?need=transport");
    const table = page.getByTestId("guest-table");
    await expect(table).toContainText("עומר נייד");
    await expect(table).not.toContainText("רותם אורחת");
    await expect(table.getByTestId("requirements")).toContainText("תל אביב");
    await page.getByTestId("filter-need").selectOption("vegan");
    await expect(table).toContainText("עומר נייד");
    await page.getByTestId("filter-need").selectOption("kids");
    await expect(table).toContainText("עומר נייד");
    await expect(table.getByTestId("requirements")).toContainText("מנות ילדים");
    await page.getByTestId("filter-need").selectOption("allergy");
    await expect(table).not.toContainText("עומר נייד");
    const csv = await (await page.request.get("/api/guests/export?format=csv")).text();
    for (const h of ["מבוגרים", "ילדים", "מנות טבעוניות", "מנות צמחוניות", "מנות ילדים", "אלרגיה למזון", "פירוט אלרגיה", "צריכים הסעה", "נקודת איסוף"]) expect(csv).toContain(h);
    expect(csv).toContain("תל אביב");
    const [xlsx] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "⬇️ Excel" }).click()]);
    expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
  });

  test("settings: choose which questions are shown and whether they are mandatory", async ({ page }) => {
    await login(page);
    await page.goto("/settings");
    await expect(page.getByTestId("question-settings")).toBeVisible();
    await page.getByTestId("dietary-required").check();
    await page.getByTestId("ask-transport").uncheck();
    await expect(page.getByTestId("transport-required")).toBeDisabled();
    await page.getByTestId("settings-save").click();
    await expect(page.getByText("ההגדרות נשמרו")).toBeVisible();
    const { rows } = await sql(`SELECT "dietaryRequired", "askTransport" FROM "WeddingSettings" WHERE id = 1`);
    expect(rows[0]).toMatchObject({ dietaryRequired: true, askTransport: false });

    await page.goto("/rsvp/preview");
    await page.getByTestId("choice-CONFIRMED").click();
    await expect(page.getByTestId("transport-question")).toHaveCount(0);
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("error-diet")).toBeVisible();
    await page.getByTestId("diet-none").click();
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    await sql(`UPDATE "WeddingSettings" SET "dietaryRequired" = false, "askTransport" = true WHERE id = 1`);
  });

  test("photos: choose the hero, reorder, describe, add and delete", async ({ page }) => {
    await login(page);
    await page.goto("/photos");
    await expect(page.getByTestId("photos-count")).toContainText("3 תמונות");
    const ids = async () => (await sql(`SELECT photos, "heroPhotoId" FROM "WeddingSettings" WHERE id = 1`)).rows[0] as { photos: { id: string; alt: string }[]; heroPhotoId: string };
    const before = await ids();

    // Choose the portrait as the hero
    await page.getByTestId("photo-hero-0").click();
    await expect(page.getByText("התמונה הראשית עודכנה")).toBeVisible();
    expect((await ids()).heroPhotoId).toBe(before.photos[0].id);

    // Reorder: the last photo moves forward
    await page.getByTestId("photo-up-2").click();
    await expect.poll(async () => (await ids()).photos.map((p) => p.id)).toEqual([before.photos[0].id, before.photos[2].id, before.photos[1].id]);

    // Alt text
    await page.getByTestId("photo-alt-1").fill("ערב בגינה");
    await page.getByTestId("photo-alt-1").blur();
    await expect(page.getByText("התיאור נשמר")).toBeVisible();
    expect((await ids()).photos[1].alt).toBe("ערב בגינה");

    // The guest site follows: hero = portrait, gallery in the new order
    await page.goto("/rsvp/preview");
    await expect(page.getByTestId("hero-photo")).toHaveAttribute("alt", "portrait");
    await expect(page.getByTestId("gallery-item-0").locator("img")).toHaveAttribute("alt", "ערב בגינה");

    // Add one more, then delete it
    await page.goto("/photos");
    await page.getByTestId("photos-upload").setInputFiles({ name: "new.jpg", mimeType: "image/jpeg", buffer: await testPhoto(1200, 800, "#e9dff6") });
    await expect(page.getByTestId("photos-count")).toContainText("4 תמונות");
    page.once("dialog", (d) => d.accept());
    await page.getByTestId("photo-delete-3").click();
    await expect(page.getByTestId("photos-count")).toContainText("3 תמונות");

    // Restore the automatic hero for later runs
    await sql(`UPDATE "WeddingSettings" SET "heroPhotoId" = '' WHERE id = 1`);
  });
});

test("10 adults and 10 children: RSVP, dashboard and Excel (the invitation says 4)", async ({ page }) => {
  const token = "e2eBigFamilyToken0123456789abcdefghijklmnopq";
  await sql(
    `INSERT INTO "Guest" (id, "fullName", phone, "consentStatus", "maxGuests", "rsvpToken", "updatedAt")
     VALUES (gen_random_uuid()::text, 'משפחה גדולה', '+972541000009', 'GRANTED', 4, $1, now())`,
    [token],
  );
  await login(page);
  const stat = async (id: string) => Number(await page.getByTestId(id).innerText());
  const before = { all: await stat("stat-confirmed"), adults: await stat("stat-adults"), children: await stat("stat-children") };

  await page.context().clearCookies(); // answer as the guest, not as the admin
  await page.goto(`/rsvp/${token}`);
  await page.getByTestId("choice-CONFIRMED").click();
  for (let i = 0; i < 9; i++) await page.getByTestId("adults-plus").click();
  for (let i = 0; i < 10; i++) await page.getByTestId("children-plus").click();
  await expect(page.getByTestId("total")).toHaveText("20");
  // Meals: up to 10 children's meals, and 20 special meals together
  await page.getByTestId("diet-kids").click();
  await page.getByTestId("kids-meals-value").press("End");
  await expect(page.getByTestId("kids-meals-value")).toHaveText("10");
  await page.getByTestId("diet-vegan").click();
  await page.getByTestId("vegan-meals-value").press("End");
  await expect(page.getByTestId("vegan-meals-value")).toHaveText("10");
  await expect(page.getByTestId("meals-total")).toContainText("20 מתוך 20");
  await page.getByTestId("transport-no").click();
  await page.getByTestId("submit").click();
  await expect(page.getByTestId("confirmation")).toBeVisible();
  await expect(page.getByTestId("answer-summary")).toContainText("סה״כ 20");

  await login(page);
  await expect(page.getByTestId("stat-confirmed")).toHaveText(String(before.all + 20));
  await expect(page.getByTestId("stat-adults")).toHaveText(String(before.adults + 10));
  await expect(page.getByTestId("stat-children")).toHaveText(String(before.children + 10));

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await (await page.request.get("/api/guests/export?format=xlsx")).body()) as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  const header = (ws.getRow(1).values as unknown[]).map(String);
  const find = (name: string) => {
    let found: ExcelJS.Row | undefined;
    ws.eachRow((r) => {
      if (r.getCell(1).value === name) found = r;
    });
    return ["מבוגרים", "ילדים", "סה״כ", "מנות ילדים", "מנות טבעוניות"].map((h) => found?.getCell(header.indexOf(h)).value);
  };
  expect(find("משפחה גדולה")).toEqual([10, 10, 20, 10, 10]);
  expect(find("סה״כ מאושרים").slice(0, 3)).toEqual([before.adults + 10, before.children + 10, before.all + 20]);
});
