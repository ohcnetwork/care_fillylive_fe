import type { Page } from "@playwright/test";

import { expect, filly, openLocations, startCall, test } from "./care";
import type { Model } from "./model";

/** What Filly's corner says it is doing. An answer is a status as well. */
const status = (page: Page) =>
  filly(page)
    .getByRole("region", { name: "Call with Filly" })
    .getByRole("status");

test("writes out what was said, then does it step by step", async ({
  page,
  model,
  facilityId,
}) => {
  await openLocations(page, facilityId);
  await startCall(page);

  await model.hears("Search for ward");
  await expect(filly(page).getByText("“Search for ward”")).toBeVisible();
  expect(await model.last()).toBe("Search for ward");
  const first = await model.asked();
  expect(first.instructions).toContain("Nothing you say is spoken");
  expect(first.tools.map(({ name }) => name)).toContain("press");
  expect(first.items[0].content![0].text).toContain("The screen now");
  // A recording that speech models take, and the languages it may be in.
  expect(model.utterances[0]).toMatch(/RIFF.{4}WAVEfmt /s);
  expect(model.utterances[0]).toMatch(/languages\[\]"\s+en\s/);

  const ref = await model.ref(/textbox "Search by name"/);
  await model.calls("fill", { fields: [{ ref, value: "Ward" }] });
  await expect(page.getByPlaceholder("Search by name")).toHaveValue("Ward");

  await model.decides(["stay_silent"]);
  await expect(status(page)).toHaveText("Listening");
  expect(model.isAsked).toBe(false);
});

test.describe("on a form that saves", () => {
  let saves: string[];
  test.beforeEach(async ({ page, facilityId }) => {
    saves = [];
    await page.route("**/api/v1/facility/*/location/**", (route) => {
      if (route.request().method() === "GET") return route.fallback();
      saves.push(route.request().postDataJSON().name);
      return route.fulfill({ json: { id: "new", name: "Ward Seven" } });
    });
    await openLocations(page, facilityId);
    await startCall(page);
  });

  /** Fills in the form, and returns the button that saves it. */
  async function add(model: Model) {
    const button = await model.control(/button "Add Location"/);
    await model.calls("press", button);
    const name = await model.ref(/textbox "Name"/);
    const kind = await model.ref(/combobox "Location Form"/);
    const fields = [
      { ref: name, value: "Ward Seven" },
      { ref: kind, value: "Ward" },
    ];
    await model.calls("fill", { fields });
    return model.control(/button "Create"/);
  }

  test("saves on a spoken yes", async ({ page, model }) => {
    await model.hears("Add a ward called ward seven");
    await model.decides(["press", await add(model)]);
    expect(await model.last()).toContain("Not pressed yet");
    await model.writes("Create it?");
    await expect(filly(page).getByRole("alert")).toContainText("“Create”?");

    await model.answers("Is that the right name?");
    await model.decides(["confirm"]);
    expect(await model.last()).toContain("not a plain yes");
    await model.writes("Yes. Shall I create it?");
    expect(saves).toEqual([]);

    // A plain yes needs no model to be understood.
    await model.answers("Yes");
    expect(await model.last()).toContain("CARE accepted the change");
    expect(saves).toEqual(["Ward Seven"]);
  });

  test("saves after a countdown when asked to", async ({ model }) => {
    await model.hears("Add a ward called ward seven and save it");
    await model.decides(["press", await add(model)]);
    expect(await model.last()).toContain("CARE accepted the change");
    expect(saves).toEqual(["Ward Seven"]);
  });
});

test("writes it out in a pause, and again when they go on", async ({
  page,
  model,
  facilityId,
}) => {
  await openLocations(page, facilityId);
  await startCall(page);
  model.finds("Pulse 84 and temperature 99");
  await model.talk();
  // Long enough to be noticed, and too short to be the end.
  await page.waitForTimeout(900);
  await model.talk();
  const { items } = await model.asked();
  const said = items.filter(({ role }) => role === "user");
  expect(said).toHaveLength(1);
  expect(model.superseded).toBeGreaterThan(0);
  // Not once more for the silence that ends it.
  expect(model.utterances).toHaveLength(1);
});

test.describe("asked for something plain", () => {
  test.beforeEach(async ({ page, facilityId }) => {
    await openLocations(page, facilityId);
    await startCall(page);
  });

  /** Puts buttons on the page that CARE does not have there. */
  const addButtons = (page: Page, ...names: string[]) =>
    page.evaluate((names) => {
      const main = document.querySelector("main")!;
      for (const name of names) {
        const button = document.createElement("button");
        button.textContent = name;
        button.onclick = () => (document.title = `Pressed ${name}`);
        main.prepend(button);
      }
    }, names);

  for (const words of ["Click on the devices.", "Open the device"])
    test(`does it without the model: ${words}`, async ({ page, model }) => {
      await model.hears(words);
      await expect(page).toHaveURL(/settings\/devices$/);
      // It is told afterwards, so it knows what they are looking at.
      const { items } = await model.asked();
      const call = items.findIndex(({ type }) => type === "function_call");
      expect(items[call - 1].content![0].text).toBe(words);
      expect(items[call]).toMatchObject({ name: "press" });
      expect(items[call + 1].call_id).toBe(items[call].call_id);
    });

  for (const words of [
    "Open devices?",
    "Don't open devices",
    "Open the devices and add one",
    "Open Asha Nair",
    "Open departments",
  ])
    test(`leaves it to the model: ${words}`, async ({ page, model }) => {
      // A name is not CARE's own word, and one of these is there twice.
      await addButtons(page, "Asha Nair", "Departments");
      await model.hears(words);
      expect(await model.last()).toBe(words);
      await expect(page).toHaveURL(/settings\/locations/);
      await expect(page).not.toHaveTitle(/Pressed/);
    });

  test("counts down before it discards", async ({ page, model }) => {
    await addButtons(page, "Discard");
    await model.hears("Discard it");
    await expect(filly(page).getByRole("alert")).toContainText("Discard");
    expect(model.isAsked).toBe(false);
    await expect(page).toHaveTitle("Pressed Discard");
  });

  test("waits for the model when something else is still open", async ({
    page,
    model,
  }) => {
    await addButtons(page, "Discard");
    await model.hears("Set the pulse to 84");
    await model.asked();
    await model.hears("Discard it");
    expect(await model.last()).toBe("Discard it");
    await expect(page).not.toHaveTitle(/Pressed/);
  });
});

test("starts over when more is said while it thinks", async ({
  page,
  model,
  facilityId,
}) => {
  await openLocations(page, facilityId);
  await startCall(page);
  await model.hears("Pulse 84");
  await model.asked();

  await model.hears("and temperature 99");
  const { items } = await model.asked();
  await model.writes("Which form?");
  const said = items.filter(({ role }) => role === "user");
  expect(said.map(({ content }) => content![0].text)).toEqual([
    "Pulse 84",
    "and temperature 99",
  ]);
  await expect(filly(page).getByText("Which form?")).toBeVisible();
});

test("goes on after noise, and asks nothing about it", async ({
  page,
  model,
  facilityId,
}) => {
  await openLocations(page, facilityId);
  await startCall(page);
  await model.hears("");
  await expect.poll(() => model.utterances.length).toBe(1);
  // It was written out before it was over.
  await page.waitForTimeout(700);
  await expect(status(page)).toHaveText("Listening");
  expect(model.isAsked).toBe(false);

  // Noise while it thinks costs a step, but not the request.
  await model.hears("Search for ward");
  await model.asked();
  await model.hears("");
  expect(await model.last()).toBe("Search for ward");
});

test("sends long speech in pieces that every speech model takes", async ({
  page,
  model,
  facilityId,
}) => {
  test.slow();
  await openLocations(page, facilityId);
  await startCall(page);
  await model.hears("A long story");
  // With breaths too short to end it.
  for (let breath = 0; breath < 25; breath++) {
    await page.waitForTimeout(300);
    await model.talk();
  }
  expect(await model.last()).toBe("A long story");

  const BYTES_PER_SECOND = 32_000;
  const lengths = model.utterances.map(
    (form) => form.length / BYTES_PER_SECOND,
  );
  expect(lengths).toHaveLength(2);
  expect(Math.max(...lengths)).toBeLessThan(29);
  expect(lengths[0] + lengths[1]).toBeGreaterThan(30);
});

test("hears nothing while the microphone is off", async ({
  page,
  model,
  facilityId,
}) => {
  await openLocations(page, facilityId);
  await startCall(page);
  await filly(page).getByRole("button", { name: "microphone off" }).click();
  await model.talk();
  await page.waitForTimeout(1_200);
  expect(model.utterances).toHaveLength(0);

  await filly(page).getByRole("button", { name: "microphone on" }).click();
  await model.hears("hello");
  await model.asked();
});

test("asks again when a step fails", async ({ page, model, facilityId }) => {
  await openLocations(page, facilityId);
  await startCall(page);
  await model.hears("Search for ward");
  await model.asked();
  model.refuse = { status: 502, code: "provider_error", once: true };
  await model.decides(["look"]);
  expect(await model.last()).toContain("button");
});

for (const [status, code, reason] of [
  [402, "insufficient_credit", "used up its credit"],
  [410, "session_expired", "reached its time limit"],
  [503, "responses_not_configured", "Voice is not set up yet"],
] as const)
  test(`says why it can't go on after ${code}`, async ({
    page,
    model,
    facilityId,
  }) => {
    model.refuse = { status, code };
    await openLocations(page, facilityId);
    await startCall(page);
    await model.hears("hello");
    await expect(filly(page).getByRole("alert")).toContainText(reason);
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
  });

test("goes on with a new token when the first one has run out", async ({
  page,
  model,
  facilityId,
}) => {
  await page.route("**/medispeak/sessions/care1/token", (route) =>
    route.fulfill({ json: { token: "mss_next" } }),
  );
  await openLocations(page, facilityId);
  await startCall(page);
  model.refuse = { status: 401, once: true };
  await model.hears("Search for ward");
  expect(await model.last()).toBe("Search for ward");
  expect(model.tokens).toEqual([
    "Bearer mss_test",
    "Bearer mss_next",
    "Bearer mss_next",
  ]);
});
