import type { Page } from "@playwright/test";

import { STAFF, expect, filly, openLocations, startCall, test } from "./care";

const pathOf = (facilityId: string) =>
  `/facility/${facilityId}/users/${STAFF.username}/filly-live`;

async function openSettings(page: Page, facilityId: string) {
  await page.goto(pathOf(facilityId));
  await expect(
    page.getByRole("heading", { name: "Filly Live settings" }),
  ).toBeVisible();
}

/** Runs what changes a setting, and waits until it is saved. */
const saved = (page: Page, change: () => Promise<unknown>) =>
  Promise.all([page.waitForResponse("**/users/set_preferences/"), change()]);

const saving = (page: Page) =>
  page.getByRole("radiogroup", { name: "When you say “save it”" });

test("is in the menu with the user's name", async ({ page, facilityId }) => {
  await openLocations(page, facilityId);
  await page.getByText(STAFF.username, { exact: true }).click();
  await page.getByRole("menuitem", { name: "Filly Live" }).click();
  await expect(page).toHaveURL(pathOf(facilityId));
  await expect(page.getByRole("switch", { name: "Show Filly" })).toBeChecked();
});

test("a call uses what was chosen, also after a reload", async ({
  page,
  model,
  facilityId,
}) => {
  await openSettings(page, facilityId);
  await saved(page, () =>
    page.getByLabel("Language you speak").selectOption("Malayalam"),
  );

  await page.reload();
  await expect(page.getByLabel("Language you speak")).toHaveValue("ml");
  await startCall(page, model);
  expect(model.languages()).toEqual(["ml"]);
  await expect(page.getByText("You are talking to Filly now.")).toBeVisible();
});

test.describe("Filly", () => {
  const button = (page: Page) =>
    filly(page).getByRole("button", { name: "Talk to Filly" });
  const place = (page: Page) => page.getByLabel("Place on the screen");
  const boxOf = async (page: Page) => {
    // Once it has stopped moving.
    await button(page).click({ trial: true });
    return (await button(page).boundingBox())!;
  };
  const middleOf = async (page: Page) => {
    const { x, y, width, height } = await boxOf(page);
    return { x: x + width / 2, y: y + height / 2 };
  };

  test("can be larger, and in another corner", async ({ page, facilityId }) => {
    await openSettings(page, facilityId);
    const size = page.getByRole("slider", { name: "Size" });
    expect((await boxOf(page)).width).toBe(64);
    await expect(place(page)).toHaveValue("bottom_right");

    await saved(page, () => size.fill("200"));
    await saved(page, () => place(page).selectOption("Top left"));
    await page.reload();
    await expect(size).toHaveAttribute("aria-valuetext", "200%");
    await expect(place(page)).toHaveValue("top_left");
    expect(await boxOf(page)).toEqual({
      x: 16,
      y: 16,
      width: 128,
      height: 128,
    });
  });

  test("can be dragged anywhere, without starting it", async ({
    page,
    facilityId,
  }) => {
    await openSettings(page, facilityId);
    const { x, y } = await middleOf(page);
    await page.mouse.move(x + 5, y + 5);
    await page.mouse.down();
    await page.mouse.move(405, 305, { steps: 8 });
    await saved(page, () => page.mouse.up());

    await expect(filly(page).getByText("Filly moved: Top left")).toBeAttached();
    await expect(place(page).locator(":checked")).toHaveText("Where I put it");
    await page.reload();
    const moved = await middleOf(page);
    expect(moved.x).toBeCloseTo(400, 0);
    expect(moved.y).toBeCloseTo(300, 0);
    await expect(filly(page).getByRole("status")).toBeHidden();

    // It never leaves the screen, and a click still starts it.
    await page.mouse.move(400, 300);
    await page.mouse.down();
    await page.mouse.move(-200, -200, { steps: 8 });
    await saved(page, () => page.mouse.up());
    expect(await boxOf(page)).toMatchObject({ x: 16, y: 16 });
    await startCall(page);
  });

  test("can be moved with the arrow keys", async ({ page, facilityId }) => {
    await openSettings(page, facilityId);
    const { x, y } = await middleOf(page);
    await button(page).focus();
    await saved(page, () => page.keyboard.press("ArrowLeft"));
    await saved(page, () => page.keyboard.press("ArrowUp"));
    // CARE has nothing at the bottom of this page, so it stays there.
    const moved = await middleOf(page);
    expect(moved.x).toBeCloseTo(x - 15, 0);
    expect(moved.y).toBeCloseTo(y - 15, 0);
    await page.keyboard.press("Enter");
    await expect(filly(page).getByRole("status")).toBeVisible();
  });
});

test("hides Filly, and brings it back", async ({ page, facilityId }) => {
  await openSettings(page, facilityId);
  const start = page.getByRole("button", { name: "Talk to Filly" });
  await expect(start).toBeVisible();

  await page.getByRole("switch", { name: "Show Filly" }).uncheck();
  await expect(start).toBeHidden();
  await page.keyboard.press("Control+Alt");
  await expect(page.getByRole("status")).toBeHidden();

  await page.getByRole("switch", { name: "Show Filly" }).check();
  await expect(start).toBeVisible();
});

test("turns the shortcut off", async ({ page, facilityId }) => {
  await openSettings(page, facilityId);
  const start = page.getByRole("button", { name: "Talk to Filly" });
  await expect(start).toHaveAttribute("title", /\+/);
  await page.getByRole("switch", { name: /^Start and stop with/ }).uncheck();
  await expect(start).toHaveAttribute("title", "Talk to Filly");
  await page.keyboard.press("Control+Alt");
  await page.waitForTimeout(300);
  await expect(start).toBeVisible();
});

test("says so when a change could not be saved, and undoes it", async ({
  page,
  facilityId,
}) => {
  await page.route("**/users/set_preferences/", (route) =>
    route.fulfill({ status: 500, json: {} }),
  );
  await openSettings(page, facilityId);
  const shortcut = page.getByRole("switch", { name: /^Start and stop with/ });
  await shortcut.click();
  await expect(page.getByText("That could not be saved.")).toBeVisible();
  await expect(shortcut).toBeChecked();
});

test("says nothing when they log out", async ({ page, facilityId }) => {
  await openLocations(page, facilityId);
  // The other tests go on with the same sign-in.
  await page.route("**/auth/logout/", (route) => route.fulfill({ json: {} }));
  await page.getByText(STAFF.username, { exact: true }).click();
  const refused = page.waitForResponse(
    (response) =>
      response.url().includes("/users/getcurrentuser/") && !response.ok(),
  );
  await page.getByRole("menuitem", { name: "Log Out" }).click();
  await refused;
  await expect(page.getByRole("textbox", { name: "Password" })).toBeVisible();
  // Not "hidden" in the end, because such a message goes away by itself.
  expect(await page.getByText(/could not be read/).count()).toBe(0);
});

test("Filly cannot see its own settings", async ({
  page,
  model,
  facilityId,
}) => {
  await openSettings(page, facilityId);
  await startCall(page, model);
  const seen = `${await model.calls("look")}\n${model.told()}`;
  expect(seen).toContain("The screen now");
  expect(seen).not.toMatch(/Show Filly|press Yes|Keep my recordings/);
});

test("uses the microphone that was chosen", async ({ page, facilityId }) => {
  await page.addInitScript(() => {
    const { mediaDevices } = navigator;
    const original = mediaDevices.getUserMedia.bind(mediaDevices);
    mediaDevices.getUserMedia = (constraints) => {
      const { deviceId } = constraints!.audio as MediaTrackConstraints;
      void mediaDevices.enumerateDevices().then((devices) => {
        const device = devices.find((one) => one.deviceId === deviceId);
        document.body.dataset.asked = device?.label;
      });
      return original(constraints);
    };
  });
  await openSettings(page, facilityId);
  const microphone = page.getByLabel("Microphone");
  await microphone.selectOption("Fake Audio Input 2");

  await page.reload();
  await expect(microphone).toHaveValue("Fake Audio Input 2");
  await startCall(page);
  await expect(page.locator("body")).toHaveAttribute(
    "data-asked",
    "Fake Audio Input 2",
  );
});

test.describe("what was chosen while Filly could speak", () => {
  test.use({
    settings: { FILLY_MODE: "live" },
    choices: { mode: "live", speaks: true, voice: "coral", size: 150 },
  });
  test("does no harm", async ({ page, model, facilityId }) => {
    await openSettings(page, facilityId);
    await expect(page.getByRole("slider", { name: "Size" })).toHaveValue("150");
    await startCall(page, model);
    await model.writes("Blood pressure is 120 over 80.");
    await expect(
      filly(page).getByText("Blood pressure is 120 over 80."),
    ).toBeVisible();
  });
});

for (const { noteSeconds, animation } of [
  { noteSeconds: 0, animation: "none" },
  { noteSeconds: 30, animation: "fillylive-out" },
])
  test.describe(`where notes stay for ${noteSeconds || "ever"}`, () => {
    test.use({ choices: { noteSeconds } });
    test("they do", async ({ page, model, facilityId }) => {
      await openLocations(page, facilityId);
      await startCall(page, model);
      const marks = [
        { shape: "underline", on: "Bio-Chemistry Lab", near: "Type" },
      ];
      expect(await model.calls("draw", { marks })).toContain("1 drawn");
      const drawing = filly(page)
        .locator("div:has([data-fillylive=ink])")
        .last();
      await expect(drawing).toHaveCSS("animation-name", animation);
      if (noteSeconds)
        await expect(drawing).toHaveCSS("animation-delay", `${noteSeconds}s`);
    });
  });

test.describe("what a save needs", () => {
  test("can be stricter than the site asks for", async ({
    page,
    facilityId,
  }) => {
    await openSettings(page, facilityId);
    await expect(saving(page).getByRole("radio")).toHaveCount(5);
    await expect(
      page.getByRole("radio", { name: /^Save after 3 seconds/ }),
    ).toBeChecked();
    const strictest = page.getByRole("radio", {
      name: /wait until I press Yes/,
    });
    await saved(page, () => strictest.check());
    await page.reload();
    await expect(strictest).toBeChecked();
  });

  test.describe("where the site asks for more", () => {
    test.use({ settings: { FILLY_COUNTDOWN: 5 }, choices: { saving: 3 } });
    test("cannot be looser", async ({ page, facilityId }) => {
      await openSettings(page, facilityId);
      await expect(
        page.getByRole("radio", { name: /^Save after 5 seconds/ }),
      ).toBeChecked();
      await expect(
        page.getByRole("radio", { name: /^Save after 3 seconds/ }),
      ).toHaveCount(0);
    });
  });

  test.describe("where the site wants Yes to be pressed", () => {
    test.use({
      settings: { FILLY_SPOKEN_YES: false },
      choices: { saving: "say_yes" },
    });
    test("leaves only that", async ({ page, model, facilityId }) => {
      await openSettings(page, facilityId);
      await expect(saving(page).getByRole("radio")).toHaveCount(1);
      await expect(saving(page).getByRole("radio")).toBeChecked();
      await startCall(page, model);
      const { instructions } = await model.asked();
      expect(instructions).toContain("does not count here");
    });
  });
});
