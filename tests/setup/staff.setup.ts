import { test as setup } from "@playwright/test";

import { signIn } from "../care";

setup("sign in", async ({ page }) => {
  await signIn(page);
  await page.context().storageState({ path: "tests/.auth/staff.json" });
});
