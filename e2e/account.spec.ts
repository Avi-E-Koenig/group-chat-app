import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// A deployed site allows five new accounts an hour, and these would use them up.
test.skip(Boolean(process.env.E2E_BASE_URL), "creates accounts");

// Its own address for each test, or together they would hit the sign-up limit.
test.beforeEach(async ({ context }) => {
  const part = () => Math.floor(Math.random() * 254) + 1;
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.${part()}.${part()}.${part()}` });
});

const newEmail = () => `${crypto.randomUUID()}@example.com`;
const PASSWORD = "correct horse";

test("signs up, out and in again with only the keyboard", async ({ page }) => {
  const email = newEmail();
  await page.goto("/sign-up");
  await page.getByLabel("Your name").focus();
  await page.keyboard.type("Ann Example");
  await page.keyboard.press("Tab");
  await page.keyboard.type(email);
  await page.keyboard.press("Tab");
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Signed in as Ann Example")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/sign-in");
  await page.goto("/app");
  await expect(page).toHaveURL("/sign-in");

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Signed in as Ann Example")).toBeVisible();
});

test("explains a failed sign-in, keeps the email and moves focus to the message", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByLabel("Password").fill("whatever it was");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid email or password")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveValue("nobody@example.com");
});

for (const path of ["/sign-in", "/sign-up"]) {
  test(`${path} is accessible and never scrolls sideways`, async ({ page }) => {
    await page.goto(path);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
