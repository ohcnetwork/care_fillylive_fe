import type { Page } from "@playwright/test";

import { drawn, expect, filly, openLocations, startCall, test } from "./care";

const facilityOf = (page: Page) => page.url().match(/facility\/([^/]+)/)![1];

test.beforeEach(async ({ page, facilityId }) => {
  await openLocations(page, facilityId);
});

test("starts, knows who is talking, and stops", async ({ page, model }) => {
  await startCall(page);
  await model.hears("hello");
  await expect(filly(page).getByText("“hello”")).toBeVisible();
  const { instructions } = await model.asked();
  expect(instructions).toContain("English, Malayalam");
  // Who, where and when, so "my" and "next week" mean something.
  expect(instructions).toMatch(
    /The clinician talking to you is \S+ \S+.*signed in to CARE as care-fac-admin, with the role /,
  );
  expect(instructions).toMatch(/They are working at \S+/);
  expect(instructions).toMatch(
    /It is \w+ \d{4}-\d\d-\d\d \d\d:\d\d\. .* Next week is from Monday \d{4}-/,
  );
  // The same for everyone else here, so the provider can cache it.
  expect(instructions).not.toContain("Ward A");
  expect(model.session).toEqual({
    facility_id: facilityOf(page),
    mode: "responses",
    language: ["en", "ml"],
  });

  await model.writes("Vitals are open.");
  await expect(filly(page).getByText("Vitals are open.")).toBeVisible();

  await filly(page).getByRole("button", { name: "Stop" }).click();
  await expect(
    filly(page).getByRole("button", { name: "Talk to Filly" }),
  ).toBeVisible();
  // Nothing they say now is sent anywhere.
  const sent = model.utterances.length;
  await model.talk();
  await page.waitForTimeout(1_000);
  expect(model.utterances).toHaveLength(sent);
});

test("answers in a small plain bubble", async ({ page, model }) => {
  await startCall(page, model);
  const words =
    "Which encounter do you mean, the one in progress for 2 days, or one of the others?";
  await model.writes(words);
  const answer = filly(page).getByText(words);
  await expect(answer).toBeVisible();
  expect((await answer.boundingBox())!.width).toBeLessThan(300);
  await expect(answer).not.toHaveCSS("font-family", /Kalam/);
});

test("its mouse has CARE's own colour", async ({ page, model }) => {
  await startCall(page, model);
  const primary = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "var(--primary)";
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  await model.calls("show", { ref: await model.ref(/button "Add Location"/) });
  const mouse = drawn(page, "mouse");
  await expect(mouse).toBeVisible();
  await expect(mouse.locator("path").first()).toHaveCSS("fill", primary);
});

test("a double click on Filly starts a call and leaves it on", async ({
  page,
}) => {
  await filly(page).getByRole("button", { name: "Talk to Filly" }).dblclick();
  await expect(filly(page).getByRole("status")).toHaveText("Listening");
  await expect(filly(page).getByRole("button", { name: "Stop" })).toBeVisible();
});

test("Control and Option start and stop a call", async ({ page }) => {
  const start = filly(page).getByRole("button", { name: "Talk to Filly" });
  const status = filly(page).getByRole("status");
  await expect(start).toBeVisible();

  // With another key it is someone else's shortcut.
  await page.keyboard.press("Control+Alt+KeyJ");
  await page.keyboard.press("Alt");
  await page.keyboard.press("Control");
  await page.waitForTimeout(300);
  await expect(start).toBeVisible();

  await page.keyboard.press("Control+Alt");
  await expect(status).toHaveText("Listening");
  await page.keyboard.press("Alt+Control");
  await expect(start).toBeVisible();
});

test("asks once after a tool, and not while they talk", async ({
  page,
  model,
}) => {
  await startCall(page, model);
  await model.calls("look");
  await page.waitForTimeout(300);
  expect(model.steps).toBe(2);

  await model.decides(["press", await model.control(/button "Add Location"/)]);
  // Long enough for the press to be over while they are still talking.
  model.finds("and now something longer");
  const talk = model.talk(2_500);
  await page.waitForTimeout(2_200);
  // One more when the press was over before they began.
  expect(model.steps).toBeLessThanOrEqual(3);
  await talk;
  await expect.poll(() => model.last()).toBe("and now something longer");
});

test("asks again when the model could not answer", async ({ page, model }) => {
  await startCall(page, model);
  const { steps } = model;
  await model.fails();
  await expect(filly(page).getByRole("status")).toHaveText(/^Still waiting/);
  await expect.poll(() => model.steps).toBe(steps + 1);

  // What they say in between gets its own reply.
  await model.fails();
  await model.hears("the vitals form");
  await model.writes("Which patient?");
  const asked = model.steps;
  await page.waitForTimeout(2_500);
  expect(model.steps).toBe(asked);
});

test("says so when an answer takes long", async ({ page, model }) => {
  await startCall(page, model);
  const status = filly(page).getByRole("status");
  // Said while the step before it is still waited for.
  await model.hears("open the devices");
  await model.asked();
  await expect(status).toHaveText("“open the devices”");
  await expect(status).toHaveText(/^Still waiting for an answer/, {
    timeout: 8_000,
  });

  await model.writes("Which devices?");
  await expect(status).toHaveText("Listening");
});

test("stays silent when the model has nothing to add", async ({
  page,
  model,
}) => {
  await startCall(page);
  // What it understood is there for as long as it takes to check it.
  const status = filly(page).getByRole("status");
  await model.hears("what about the encounters");
  await expect(status).toHaveText("“what about the encounters”");
  await model.decides(["stay_silent"]);
  await expect(status).toHaveText("Listening", { timeout: 10_000 });
  expect(model.isAsked).toBe(false);

  // Chosen before the look had an answer, so it does not count.
  await model.hears("look at this");
  await model.decides(["look"], ["stay_silent"]);
  await model.asked();
});

test("turns the microphone off and on", async ({ page }) => {
  await startCall(page);
  await filly(page)
    .getByRole("button", { name: "Turn microphone off" })
    .click();
  await expect(filly(page).getByRole("status")).toHaveText("Microphone off");
  await filly(page).getByRole("button", { name: "Turn microphone on" }).click();
  await expect(filly(page).getByRole("status")).toHaveText("Listening");
});

for (const [status, reason] of [
  [403, "don't have access to Filly"],
  [502, "The call with Filly was lost"],
] as const)
  test(`explains why a call cannot start, after a ${status}`, async ({
    page,
  }) => {
    await page.route("**/care_filly/v1/medispeak/sessions", (route) =>
      route.fulfill({ status, json: {} }),
    );
    await filly(page).getByRole("button", { name: "Talk to Filly" }).click();
    await expect(filly(page).getByRole("alert")).toContainText(reason);
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
  });

test("explains a blocked microphone", async ({ page }) => {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("No", "NotAllowedError"));
  });
  await filly(page).getByRole("button", { name: "Talk to Filly" }).click();
  await expect(filly(page).getByRole("alert")).toContainText(
    "needs your microphone",
  );
});

test("says so when the microphone goes away, or can't be listened to", async ({
  page,
}) => {
  await page.evaluate(() => {
    const { mediaDevices } = navigator;
    const open = mediaDevices.getUserMedia.bind(mediaDevices);
    mediaDevices.getUserMedia = async (wanted) => {
      const stream = await open(wanted);
      const [track] = stream.getAudioTracks();
      addEventListener("unplug", () => track.dispatchEvent(new Event("ended")));
      return stream;
    };
  });
  const start = filly(page).getByRole("button", { name: "Talk to Filly" });
  const alert = filly(page).getByRole("alert");
  await start.click();
  await expect(filly(page).getByRole("status")).toHaveText("Listening");
  await page.evaluate(() => dispatchEvent(new Event("unplug")));
  await expect(alert).toContainText("Your microphone was disconnected.");
  await expect(alert).toHaveClass(/text-destructive/);

  await page.route("**/vad/**", (route) => route.abort());
  await start.click();
  await expect(alert).toContainText("Filly could not start listening.");
});

test("does not hold on to the speech detector", async ({ page }) => {
  // Firefox never gives up such a wait, nor the memory of a page that has one.
  await page.addInitScript(() =>
    Object.assign(Atomics, {
      waitAsync() {
        Object.assign(window, { isWaiting: true });
        return { value: new Promise(() => {}) };
      },
    }),
  );
  await page.reload();
  await startCall(page);
  expect(await page.evaluate(() => "isWaiting" in window)).toBe(false);
});

test("is only offered to staff inside a facility", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /^Good/ })).toBeVisible();
  await expect(
    filly(page).getByRole("button", { name: "Talk to Filly" }),
  ).toBeHidden();
});

test("shows a picture of Filly where it cannot move", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  const button = filly(page).getByRole("button", { name: "Talk to Filly" });
  await expect(button.locator("img")).toBeVisible();
  await expect(button.locator("canvas")).toBeHidden();
});
