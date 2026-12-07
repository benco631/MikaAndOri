/**
 * The public RSVP website (default guest flow) on desktop and mobile, and the admin tools
 * around it. Runs after rsvp.spec.ts and switches the shared test database to the website flow.
 */
import { test, expect, devices, type Page } from "@playwright/test";
import "dotenv/config";
import pg from "pg";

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

test.beforeAll(async () => {
  await sql(`UPDATE "WeddingSettings" SET "guestFlow" = 'website', "rsvpPhase" = 'RSVP', "publicRsvpEnabled" = true, "brideName" = 'נועה', "rsvpDeadline" = '2027-06-01' WHERE id = 1`);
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
});

test.describe("guest website – desktop", () => {
  test("unknown and malformed links show a generic page", async ({ page }) => {
    for (const path of ["/rsvp/" + "f".repeat(64), "/rsvp/abc", "/rsvp/preview"]) {
      const res = await page.goto(path);
      expect(res?.status()).toBe(404);
      await expect(page.getByTestId("invalid-link")).toBeVisible();
      await expect(page.locator("body")).not.toContainText("רותם");
    }
  });

  test("personal page: details, counters, submit and update", async ({ page }) => {
    const res = await page.goto(`/rsvp/${T_DESKTOP}`);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("couple")).toContainText("נועה");
    await expect(page.getByTestId("greeting")).toContainText("רותם");
    await expect(page.getByTestId("nav-waze")).toHaveAttribute("href", /waze\.com/);
    await expect(page.getByTestId("nav-google")).toHaveAttribute("href", /google\./);
    await expect(page.getByTestId("add-calendar")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("541000001");

    await page.getByTestId("choice-CONFIRMED").click();
    await expect(page.getByTestId("adults-value")).toHaveText("1");
    await page.getByTestId("adults-plus").click();
    await page.getByTestId("children-plus").click();
    await page.getByTestId("children-plus").click();
    await expect(page.getByTestId("total")).toHaveText("4");
    await expect(page.getByTestId("children-plus")).toBeDisabled(); // limit 4 reached
    await expect(page.getByTestId("adults-plus")).toBeDisabled();
    await page.getByTestId("children-minus").click();
    await expect(page.getByTestId("total")).toHaveText("3");
    await page.getByTestId("dietary").fill("צמחוני");
    await page.getByTestId("message").fill("מזל טוב!");
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    await expect(page.getByTestId("answer-summary")).toContainText("3");
    await noHorizontalOverflow(page);

    // Reload: the saved answer is shown; update it to "not coming".
    await page.reload();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    await page.getByTestId("edit-answer").click();
    await page.getByTestId("choice-DECLINED").click();
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    const { rows } = await sql(`SELECT "rsvpStatus", adults, children, "rsvpSubmissionCount" FROM "Guest" WHERE "rsvpToken" = $1`, [T_DESKTOP]);
    expect(rows[0]).toMatchObject({ rsvpStatus: "DECLINED", adults: 0, children: 0, rsvpSubmissionCount: 2 });
  });

  test("calendar file downloads", async ({ request }) => {
    const res = await request.get(`/rsvp/${T_DESKTOP}/calendar`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/calendar");
    expect(await res.text()).toContain("DTSTART:20270610T163000Z");
  });
});

test.describe("guest website – mobile", () => {
  const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 13"];
  test.use(iphone);

  test("mobile layout, limits and an undecided answer", async ({ page }) => {
    await page.goto(`/rsvp/${T_MOBILE}`);
    await expect(page.getByTestId("greeting")).toContainText("עומר");
    await noHorizontalOverflow(page);
    await page.getByTestId("choice-CONFIRMED").click();
    await page.getByTestId("adults-plus").click();
    await page.getByTestId("adults-plus").click();
    await expect(page.getByTestId("total")).toHaveText("3");
    await expect(page.getByTestId("adults-plus")).toBeDisabled();
    await expect(page.getByTestId("limit-note")).toContainText("3");
    await page.getByTestId("choice-UNDECIDED").click();
    await expect(page.getByTestId("adults-value")).toHaveCount(0);
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation")).toBeVisible();
    await noHorizontalOverflow(page);
    const { rows } = await sql(`SELECT "rsvpStatus", adults FROM "Guest" WHERE "rsvpToken" = $1`, [T_MOBILE]);
    expect(rows[0]).toMatchObject({ rsvpStatus: "UNDECIDED", adults: null });
  });

  test("confirm from the phone", async ({ page }) => {
    await page.goto(`/rsvp/${T_MOBILE}`);
    await page.getByTestId("edit-answer").click();
    await page.getByTestId("choice-CONFIRMED").click();
    await page.getByTestId("adults-plus").click();
    await page.getByTestId("submit").click();
    await expect(page.getByTestId("confirmation-title")).toBeVisible();
    await expect(page.getByTestId("answer-summary")).toContainText("2");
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
  });
});
