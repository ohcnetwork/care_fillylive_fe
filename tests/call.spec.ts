import { drawn, expect, filly, openLocations, startCall, test } from "./care";

test.beforeEach(async ({ page, facilityId }) => {
  await openLocations(page, facilityId);
});

test("starts, reports what was used, and stops", async ({ page, model }) => {
  await startCall(page);
  expect(model.offer!.instructions).toContain("English, Malayalam");
  // Who, where and when, so "my" and "next week" mean something.
  expect(model.offer!.instructions).toMatch(
    /The clinician talking to you is \S+ \S+.*signed in to CARE as care-fac-admin, with the role /,
  );
  expect(model.offer!.instructions).toMatch(/They are working at \S+/);
  expect(model.offer!.instructions).toMatch(
    /It is \w+ \d{4}-\d\d-\d\d \d\d:\d\d\. .* Next week is from Monday \d{4}-/,
  );
  // Patients' details stay out of what Medispeak is sent.
  expect(model.offer!.instructions).not.toContain("Ward A");

  await model.hears("hello");
  await expect(filly(page).getByText("“hello”")).toBeVisible();
  await model.calls("look");
  await expect.poll(() => model.reports.length).toBe(1);

  await model.says("Vitals are open.");
  await expect(filly(page).getByText("Vitals are open.")).toBeVisible();

  await filly(page).getByRole("button", { name: "Stop" }).click();
  await expect(
    filly(page).getByRole("button", { name: "Talk to Filly" }),
  ).toBeVisible();
  await expect.poll(() => model.reports.at(-1)?.finished).toBe(true);
  // The call's own token, because the first one may run out before it ends.
  expect([...model.tokens]).toEqual(["Bearer mss_call"]);
  expect(model.reports.at(-1)?.usage).toMatchObject({
    text_input: 100,
    text_output: 10,
    transcription_seconds: 1,
  });
});

test("answers in a small plain bubble", async ({ page, model }) => {
  await startCall(page);
  const words =
    "Which encounter do you mean, the one in progress for 2 days, or one of the others?";
  await model.says(words);
  const answer = filly(page).getByText(words);
  await expect(answer).toBeVisible();
  expect((await answer.boundingBox())!.width).toBeLessThan(300);
  await expect(answer).not.toHaveCSS("font-family", /Kalam/);
});

test("its mouse has CARE's own colour", async ({ page, model }) => {
  await startCall(page);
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

test("replies once after a tool, and not over the clinician", async ({
  page,
  model,
}) => {
  await startCall(page);
  const replies = async () =>
    (await model.sent()).filter(({ type }) => type === "response.create")
      .length;
  await model.calls("look");
  await expect.poll(replies).toBe(1);

  await model.startsTalking();
  await model.calls("look");
  await page.waitForTimeout(300);
  expect(await replies()).toBe(1);
});

test("asks again when the model could not answer", async ({ page, model }) => {
  await startCall(page);
  const replies = async () =>
    (await model.sent()).filter(({ type }) => type === "response.create")
      .length;
  await model.hears("open the vitals form");
  const before = await replies();
  await model.fails();
  await expect(filly(page).getByRole("status")).toHaveText("Thinking…");
  await expect.poll(replies).toBe(before + 1);

  // What they say in between gets its own reply.
  await model.fails();
  await model.says("Which patient?");
  await page.waitForTimeout(2_500);
  expect(await replies()).toBe(before + 1);
});

test("stays silent when the model has nothing to add", async ({
  page,
  model,
}) => {
  await startCall(page);
  const replies = async () =>
    (await model.sent()).filter(({ type }) => type === "response.create")
      .length;

  // What it understood is there for as long as it takes to check it.
  const status = filly(page).getByRole("status");
  await model.hears("open the encounters");
  await expect(status).toHaveText("“open the encounters”");
  await model.calls("stay_silent");
  await expect(status).toHaveText("Listening", { timeout: 10_000 });
  await page.waitForTimeout(300);
  expect(await replies()).toBe(0);

  // Chosen before the look had an answer, so it does not count.
  await model.decides(["look"], ["stay_silent"]);
  await expect.poll(replies).toBe(1);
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

for (const [status, code, message] of [
  [402, "usage_limit_exceeded", "has used up its voice minutes"],
  [502, "provider_error", "The call with Filly was lost"],
] as const) {
  test(`explains ${code}`, async ({ page, model }) => {
    model.refuse = { status, code };
    await filly(page).getByRole("button", { name: "Talk to Filly" }).click();
    await expect(filly(page).getByRole("alert")).toContainText(message);
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
  });
}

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

test("stops when Medispeak ends the call or the line drops", async ({
  page,
  model,
}) => {
  await startCall(page);
  model.endReason = "time_limit";
  await model.calls("look").catch(() => {});
  await expect(filly(page).getByRole("alert")).toContainText("time limit");

  model.endReason = null;
  await startCall(page);
  await model.hangUp();
  await expect(filly(page).getByRole("alert")).toContainText("was lost");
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
