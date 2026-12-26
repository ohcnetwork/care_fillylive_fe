import { expect, filly, openLocations, test } from "./care";

test.skip(process.platform !== "darwin", "needs graphics Chromium can use");
test.use({ launchOptions: { args: ["--use-angle=metal", "--enable-gpu"] } });

test("Filly moves", async ({ page, facilityId }) => {
  await openLocations(page, facilityId);
  const button = filly(page).getByRole("button", { name: "Talk to Filly" });
  await expect(button.locator("canvas")).toBeVisible();
  const before = await button.screenshot();
  await expect
    .poll(async () => before.equals(await button.screenshot()))
    .toBe(false);
});
