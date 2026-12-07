import { test, expect, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("סיסמה").fill("e2e-admin-password");
  await page.getByRole("button", { name: "כניסה" }).click();
  await expect(page.getByRole("heading", { name: "לוח בקרה" })).toBeVisible();
}

test("unauthenticated users are redirected to login", async ({ page }) => {
  await page.goto("/guests");
  await expect(page).toHaveURL(/\/login$/);
});

test("wrong password is rejected", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("סיסמה").fill("wrong");
  await page.getByRole("button", { name: "כניסה" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "סיסמה שגויה" })).toBeVisible();
});

test("import a pasted list with consent", async ({ page }) => {
  await login(page);
  await page.goto("/import");
  await page.getByRole("button", { name: "📋 הדבקת רשימה" }).click();
  await page.getByTestId("import-text").fill("דנה כהן, 050-1234567\nיוסי לוי 052-7654321\n0501234567\nלא טלפון");
  await page.getByTestId("import-consent").check();
  await page.getByTestId("import-submit").click();
  const result = page.getByTestId("import-result");
  await expect(result).toContainText("נוספו");
  await expect(result).toContainText("שורה 4");
  await expect(result.locator(".text-emerald-700")).toHaveText("2");
});

test("guest table search and invitation", async ({ page }) => {
  await login(page);
  await page.goto("/guests");
  const table = page.getByTestId("guest-table");
  await expect(table).toContainText("דנה כהן");
  await page.getByLabel("חיפוש").fill("יוסי");
  await expect(table).not.toContainText("דנה כהן");
  await page.getByLabel("חיפוש").fill("");
  await table.getByLabel("בחירת דנה כהן").check();
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("send-invites").click();
  await expect(page.getByText("נכנסו לתור: 1")).toBeVisible();
});

test("full RSVP conversation in the simulator", async ({ page }) => {
  await login(page);
  await page.goto("/simulator");
  await page.getByTestId("sim-guest").selectOption({ label: "דנה כהן · 050-123-4567" });
  const chat = page.getByTestId("chat");
  await expect(chat).toContainText("נועה ואיתי שמחים להזמין אותך");

  await chat.getByRole("button", { name: "מגיעים 🎉" }).last().click();
  await expect(chat).toContainText("כמה מבוגרים תגיעו");

  await page.getByTestId("sim-input").fill("אני ואשתי");
  await page.getByTestId("sim-send").click();
  await expect(chat).toContainText("יגיעו גם ילדים");

  await page.getByTestId("sim-input").fill("שני ילדים");
  await page.getByTestId("sim-send").click();
  await expect(chat).toContainText("לסיכום: 2 מבוגרים ו-2 ילדים – סה״כ 4");

  await chat.getByRole("button", { name: "נכון, מאשרים ✅" }).last().click();
  await expect(chat).toContainText("נרשם!");
  await expect(page.getByTestId("sim-numbers")).toContainText("מבוגרים: 2 · ילדים: 2 · סה״כ: 4");
});

test("duplicate webhook is detected", async ({ page }) => {
  await login(page);
  await page.goto("/simulator");
  await page.getByTestId("sim-guest").selectOption({ label: "דנה כהן · 050-123-4567" });
  await page.getByTestId("sim-input").fill("תודה רבה!");
  await page.getByRole("button", { name: /webhook כפול/ }).click();
  await expect(page.getByText("כפילויות שזוהו 1")).toBeVisible();
});

test("dashboard reflects the confirmed numbers", async ({ page }) => {
  await login(page);
  await expect(page.getByTestId("stat-confirmed")).toHaveText("4");
  await expect(page.getByTestId("stat-adults")).toHaveText("2");
  await expect(page.getByTestId("stat-children")).toHaveText("2");
  await expect(page.getByTestId("stat-contacts")).toHaveText("2");
});

test("manual RSVP edit and takeover on the guest page", async ({ page }) => {
  await login(page);
  await page.goto("/guests");
  await page.getByRole("link", { name: "יוסי לוי", exact: true }).click();
  await expect(page.getByTestId("guest-name")).toHaveText("יוסי לוי");
  await page.getByTestId("rsvp-status").selectOption("CONFIRMED");
  await page.getByTestId("rsvp-adults").fill("3");
  await page.getByTestId("rsvp-children").fill("1");
  await page.getByTestId("rsvp-save").click();
  await expect(page.getByText("אישור ההגעה עודכן")).toBeVisible();

  await page.getByTestId("takeover").click();
  await expect(page.getByText("השתלטות ידנית הופעלה")).toBeVisible();
  await expect(page.getByTestId("takeover")).toContainText("החזרה לבוט");

  await page.goto("/");
  await expect(page.getByTestId("stat-confirmed")).toHaveText("8");
});

test("settings are editable", async ({ page }) => {
  await login(page);
  await page.goto("/settings");
  await page.getByTestId("bride").fill("מאיה");
  await page.getByTestId("settings-save").click();
  await expect(page.getByText("ההגדרות נשמרו")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("bride")).toHaveValue("מאיה");
});

test("pausing automated messaging", async ({ page }) => {
  await login(page);
  const toggle = page.getByTestId("pause-toggle");
  await expect(toggle).toContainText("פעילות");
  await toggle.click();
  await expect(toggle).toContainText("מושהות");
  page.once("dialog", (d) => d.accept());
  await toggle.click();
  await expect(toggle).toContainText("פעילות");
});

test("exports download as Excel and CSV", async ({ page }) => {
  await login(page);
  await page.goto("/guests");
  const [xlsx] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "⬇️ Excel" }).click()]);
  expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "⬇️ CSV" }).click()]);
  expect(csv.suggestedFilename()).toMatch(/\.csv$/);
});

test("setup wizard: checklist, safe test mode and a simulated test message", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "חיבור וואטסאפ", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "חיבור מספר וואטסאפ עסקי" })).toBeVisible();
  await expect(page.getByTestId("setup-checks")).toContainText("מזהה מספר טלפון");
  await expect(page.getByTestId("check-connection")).toBeDisabled(); // simulator mode: nothing to check
  await page.getByTestId("test-recipients").fill("050-765-4321");
  await page.getByTestId("save-test-mode").click();
  await expect(page.getByText("נשמר. מצב בדיקה פעיל.")).toBeVisible();
  await page.getByTestId("send-test-message").click();
  await expect(page.getByText("הודעת בדיקה נשלחה לסימולטור")).toBeVisible();
  // Turning test mode off needs the typed phrase
  await page.getByRole("button", { name: "כיבוי מצב בדיקה (שליחה לכולם)" }).click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: "כיבוי מצב בדיקה" });
  await expect(confirm).toBeDisabled();
  await page.getByRole("dialog").getByRole("textbox").fill("הפעלה מלאה");
  await confirm.click();
  await expect(page.getByText("מצב בדיקה כובה")).toBeVisible();
});
