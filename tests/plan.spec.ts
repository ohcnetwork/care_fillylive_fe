import type { Page } from "@playwright/test";

import { expect, filly, openLocations, startCall } from "./care";
import { type Planner, lastOf, test } from "./planner";

/** What Filly's corner says it is doing. An answer is a status as well. */
const status = (page: Page) =>
  filly(page)
    .getByRole("region", { name: "Call with Filly" })
    .getByRole("status");

test.describe("in plan mode", () => {
  test.use({ choices: { mode: "plan" } });

  test("writes out what was said, then does it step by step", async ({
    page,
    planner,
    model,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    expect(model.offer).toBeNull();

    await planner.hears("Search for ward");
    await expect(filly(page).getByText("“Search for ward”")).toBeVisible();
    const first = await planner.calls(["look"]);
    expect(first.instructions).toContain("Nothing you say is spoken");
    expect(first.tools.map(({ name }) => name)).toContain("press");
    expect(first.items[0].content![0].text).toContain("The screen now");
    expect(lastOf(first)).toBe("Search for ward");
    // A recording that speech models take, and the languages it may be in.
    expect(planner.utterances[0]).toMatch(/RIFF.{4}WAVEfmt /s);
    expect(planner.utterances[0]).toMatch(/languages\[\]"\s+en\s/);

    const seen = lastOf(await planner.asked());
    const search = seen.match(/^(e\d+) .*search/im)![1];
    await planner.calls(["fill", { fields: [{ ref: search, value: "Ward" }] }]);
    await expect(page.getByPlaceholder(/search/i).first()).toHaveValue("Ward");

    await planner.calls(["stay_silent"]);
    await expect(status(page)).toHaveText("Listening");
    expect(planner.waiting).toBe(0);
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
    async function add(planner: Planner) {
      const button = await planner.control(/button "Add Location"/);
      await planner.calls(["press", button]);
      const name = await planner.ref(/textbox "Name"/);
      const kind = await planner.ref(/combobox "Location Form"/);
      const fields = [
        { ref: name, value: "Ward Seven" },
        { ref: kind, value: "Ward" },
      ];
      await planner.calls(["fill", { fields }]);
      return planner.control(/button "Create"/);
    }

    test("saves on a spoken yes", async ({ page, planner }) => {
      await planner.hears("Add a ward called ward seven");
      await planner.calls(["press", await add(planner)]);
      expect(lastOf(await planner.writes("Create it?"))).toContain(
        "Not pressed yet",
      );
      await expect(filly(page).getByRole("alert")).toContainText("“Create”?");

      await planner.answers("Is that the right name?");
      await planner.calls(["confirm"]);
      expect(lastOf(await planner.writes("Yes. Shall I create it?"))).toContain(
        "not a plain yes",
      );
      expect(saves).toEqual([]);

      // A plain yes needs no model to be understood.
      await planner.answers("Yes");
      expect(lastOf(await planner.asked())).toContain(
        "CARE accepted the change",
      );
      expect(saves).toEqual(["Ward Seven"]);
    });

    test("saves after a countdown when asked to", async ({ planner }) => {
      await planner.hears("Add a ward called ward seven and save it");
      await planner.calls(["press", await add(planner)]);
      expect(lastOf(await planner.asked())).toContain(
        "CARE accepted the change",
      );
      expect(saves).toEqual(["Ward Seven"]);
    });
  });

  test("writes it out in a pause, and again when they go on", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    planner.finds("Pulse 84 and temperature 99");
    await planner.talk();
    // Long enough to be noticed, and too short to be the end.
    await page.waitForTimeout(900);
    await planner.talk();
    const { items } = await planner.asked();
    const said = items.filter(({ role }) => role === "user");
    expect(said).toHaveLength(1);
    expect(planner.superseded).toBeGreaterThan(0);
    // Not once more for the silence that ends it.
    expect(planner.utterances).toHaveLength(1);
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
      test(`does it without the model: ${words}`, async ({ page, planner }) => {
        await planner.hears(words);
        await expect(page).toHaveURL(/settings\/devices$/);
        // It is told afterwards, so it knows what they are looking at.
        const { items } = await planner.asked();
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
      test(`leaves it to the model: ${words}`, async ({ page, planner }) => {
        // A name is not CARE's own word, and one of these is there twice.
        await addButtons(page, "Asha Nair", "Departments");
        await planner.hears(words);
        expect(lastOf(await planner.asked())).toBe(words);
        await expect(page).toHaveURL(/settings\/locations/);
        await expect(page).not.toHaveTitle(/Pressed/);
      });

    test("counts down before it discards", async ({ page, planner }) => {
      await addButtons(page, "Discard");
      await planner.hears("Discard it");
      await expect(filly(page).getByRole("alert")).toContainText("Discard");
      expect(planner.waiting).toBe(0);
      await expect(page).toHaveTitle("Pressed Discard");
    });

    test("waits for the model when something else is still open", async ({
      page,
      planner,
    }) => {
      await addButtons(page, "Discard");
      await planner.hears("Set the pulse to 84");
      await planner.asked();
      planner.drop();
      await planner.hears("Discard it");
      expect(lastOf(await planner.asked())).toBe("Discard it");
      await expect(page).not.toHaveTitle(/Pressed/);
    });
  });

  test("starts over when more is said while it thinks", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    await planner.hears("Pulse 84");
    await planner.asked();
    planner.drop();

    await planner.hears("and temperature 99");
    const { items } = await planner.writes("Which form?");
    const said = items.filter(({ role }) => role === "user");
    expect(said.map(({ content }) => content![0].text)).toEqual([
      "Pulse 84",
      "and temperature 99",
    ]);
    await expect(filly(page).getByText("Which form?")).toBeVisible();
  });

  test("goes on after noise, and asks nothing about it", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    await planner.hears("");
    await expect.poll(() => planner.utterances.length).toBe(1);
    // It was written out before it was over.
    await page.waitForTimeout(700);
    await expect(status(page)).toHaveText("Listening");
    expect(planner.waiting).toBe(0);

    // Noise while it thinks costs a step, but not the request.
    await planner.hears("Search for ward");
    await planner.asked();
    planner.drop();
    await planner.hears("");
    expect(lastOf(await planner.asked())).toBe("Search for ward");
  });

  test("sends long speech in pieces that every speech model takes", async ({
    page,
    planner,
    facilityId,
  }) => {
    test.slow();
    await openLocations(page, facilityId);
    await startCall(page);
    await planner.hears("A long story");
    // With breaths too short to end it.
    for (let breath = 0; breath < 25; breath++) {
      await page.waitForTimeout(300);
      await planner.talk();
    }
    expect(lastOf(await planner.asked())).toBe("A long story");

    const BYTES_PER_SECOND = 32_000;
    const lengths = planner.utterances.map(
      (form) => form.length / BYTES_PER_SECOND,
    );
    expect(lengths).toHaveLength(2);
    expect(Math.max(...lengths)).toBeLessThan(29);
    expect(lengths[0] + lengths[1]).toBeGreaterThan(30);
  });

  test("hears nothing while the microphone is off", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    await filly(page).getByRole("button", { name: "microphone off" }).click();
    await planner.talk();
    await page.waitForTimeout(1_200);
    expect(planner.utterances).toHaveLength(0);

    await filly(page).getByRole("button", { name: "microphone on" }).click();
    await planner.hears("hello");
    await planner.asked();
  });

  test("asks again when a step fails, and says when it can't go on", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    await planner.hears("Search for ward");
    await planner.asked();
    planner.refuse = { status: 502, code: "provider_error", once: true };
    await planner.calls(["look"]);
    expect(lastOf(await planner.asked())).toContain("button");

    planner.refuse = { status: 402, code: "insufficient_credit" };
    await planner.calls(["look"]);
    await expect(filly(page).getByText(/used up its voice/)).toBeVisible();
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
  });

  test("says so when it is not set up either", async ({
    page,
    planner,
    facilityId,
  }) => {
    planner.refuse = { status: 503, code: "plan_not_configured" };
    await openLocations(page, facilityId);
    await startCall(page);
    await planner.hears("hello");
    await expect(filly(page).getByRole("alert")).toContainText(
      "Voice is not set up yet",
    );
  });

  test("goes on with a new token when the first one has run out", async ({
    page,
    planner,
    facilityId,
  }) => {
    await page.route("**/medispeak/sessions/care1/token", (route) =>
      route.fulfill({ json: { token: "mss_next" } }),
    );
    await openLocations(page, facilityId);
    await startCall(page);
    planner.refuse = { status: 401, once: true };
    await planner.hears("Search for ward");
    expect(lastOf(await planner.asked())).toBe("Search for ward");
    expect(planner.tokens).toEqual([
      "Bearer mss_test",
      "Bearer mss_next",
      "Bearer mss_next",
    ]);
  });

  test("the settings say that it only writes", async ({ page, facilityId }) => {
    await page.goto(`/facility/${facilityId}/users/care-fac-admin/filly-live`);
    await expect(page.getByRole("radio", { name: /^Plan/ })).toBeChecked();
    const speaks = page.getByRole("switch", { name: "Say answers out loud" });
    await expect(speaks).toBeDisabled();
    await expect(page.getByLabel("Voice")).toBeDisabled();

    await page.getByRole("radio", { name: /^Live/ }).check();
    await expect(speaks).toBeChecked();
    await expect(page.getByLabel("Voice")).toBeEnabled();
  });
});

test.describe("where the site chose no mode", () => {
  test.use({ settings: { FILLY_MODE: undefined } });
  test("starts in plan mode", async ({ page, planner, model, facilityId }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    await planner.hears("hello");
    await planner.asked();
    expect(model.offer).toBeNull();
  });
});

test("takes over where live voice is not set up", async ({
  page,
  planner,
  model,
  facilityId,
}) => {
  model.refuse = { status: 503, code: "live_not_configured" };
  await openLocations(page, facilityId);
  await startCall(page);
  await planner.hears("How many wards are there?");
  const { instructions } = await planner.calls([
    "answer",
    { title: "**3** wards" },
  ]);
  expect(instructions).toContain("Nothing you say is spoken");
  await expect(filly(page).getByText("3 wards")).toBeVisible();
  // An answer that is only written is complete once it is there.
  await expect(status(page)).toHaveText("Listening");
  expect(planner.waiting).toBe(0);
});
