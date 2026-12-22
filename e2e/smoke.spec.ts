import { expect, test } from "@playwright/test";

// Runs after each production deploy, so it writes nothing anyone can see.
const password = process.env.E2E_BASE_URL ? process.env.E2E_PASSWORD : process.env.ABLY_API_KEY && "only-for-tests";
test.skip(!password, "needs the demo accounts and Ably");
test.skip(({ viewport }) => viewport!.width < 760, "runs once");

test("a member can sign in, read, connect and sign out", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("smoke@avi-koenig.dev");
  await page.getByLabel("Password").fill(password!);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").filter({ hasText: "Route for tonight" })).toBeAttached();
  await expect(page.getByTestId("online")).toContainText("you");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");
});
