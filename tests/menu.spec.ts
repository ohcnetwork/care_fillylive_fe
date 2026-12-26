import type { Page } from "@playwright/test";

import { expect, filly, openForm, openLocations, startCall } from "./care";
import { audioFile, lastOf, test } from "./planner";

const menu = (page: Page) =>
  filly(page).getByRole("dialog", { name: "Filly's menu" });

async function openMenu(page: Page) {
  await filly(page).getByRole("button", { name: "Filly's menu" }).click();
  await expect(menu(page)).toBeVisible();
}

const languages = (page: Page) =>
  menu(page)
    .getByRole("group", { name: "Language you speak" })
    .getByRole("radio");

async function openHistory(page: Page) {
  await openMenu(page);
  await menu(page).getByRole("button", { name: "Recording history" }).click();
}

const recordings = (page: Page) => menu(page).locator("summary");

/** What the open recording says about itself. */
const detail = (page: Page, name: string) =>
  menu(page).locator(`dt:text-is("${name}") + dd`);

const upload = async (page: Page, ms: number) => {
  const file = await audioFile(page, ms);
  await openMenu(page);
  await menu(page).getByLabel("Upload audio file").setInputFiles(file);
};

const stop = (page: Page) =>
  filly(page).getByRole("button", { name: "Stop" }).click();

test.describe("the menu", () => {
  // The languages that are there when a site sets up none.
  test.use({ settings: { FILLY_LANGUAGES: undefined } });

  test("opens with the button or a right click, and closes again", async ({
    page,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await openMenu(page);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();

    const start = filly(page).getByRole("button", { name: "Talk to Filly" });
    await start.click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    await page.getByRole("heading", { name: "Locations", level: 1 }).click();
    await expect(menu(page)).toBeHidden();

    await openMenu(page);
    await menu(page).getByRole("link", { name: "All settings" }).click();
    await expect(
      page.getByRole("heading", { name: "Filly Live settings" }),
    ).toBeVisible();
    await expect(menu(page)).toBeHidden();
  });

  test("sets the language that a live call expects", async ({
    page,
    model,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await openMenu(page);
    await expect(languages(page)).toHaveCount(5);
    await expect(menu(page).getByLabel("Detect it")).toBeChecked();
    await menu(page).getByLabel("Hindi").check();
    await page.keyboard.press("Escape");
    // At once, also when CARE has not saved it yet.
    await startCall(page);
    expect(model.offer).toMatchObject({ languages: ["hi"] });
    expect(model.offer!.instructions).toContain(
      "Expect Hindi, often mixed with English.",
    );
    await stop(page);

    await page.reload();
    await openMenu(page);
    await expect(menu(page).getByLabel("Hindi")).toBeChecked();
    await menu(page).getByLabel("Detect it").check();
    await page.keyboard.press("Escape");
    await startCall(page);
    expect(model.offer).toMatchObject({ languages: ["en", "hi", "ml", "ta"] });
  });

  for (const { set, shown } of [
    { set: "en, ML,nonsense", shown: ["Detect it", "English", "Malayalam"] },
    // With one language there is nothing to choose.
    { set: "ml", shown: [] },
  ])
    test.describe(`where the site has set up ${set}`, () => {
      test.use({ settings: { FILLY_LANGUAGES: set } });
      test("offers no other languages", async ({ page, facilityId }) => {
        await openLocations(page, facilityId);
        await openMenu(page);
        await expect(languages(page)).toHaveCount(shown.length);
        for (const name of shown)
          await expect(menu(page).getByLabel(name)).toBeVisible();
      });
    });

  test.describe("with a large Filly at the top left", () => {
    test.use({ choices: { size: 250, place: { x: 0, y: 0 } } });
    test("opens where there is room", async ({ page, facilityId }) => {
      await openLocations(page, facilityId);
      const start = filly(page).getByRole("button", { name: "Talk to Filly" });
      const own = { x: 16, y: 16, width: 160, height: 160 };
      // It slides in.
      await expect.poll(() => start.boundingBox()).toEqual(own);
      await openMenu(page);
      const box = (await menu(page).boundingBox())!;
      expect(box.x).toBe(16);
      expect(box.y).toBeGreaterThan(own.y + own.height);
      expect(box.y + box.height).toBeLessThanOrEqual(768);
    });
  });

  test.describe("in plan mode", () => {
    test.use({ choices: { mode: "plan", language: "ta" } });
    test("sets the language that speech is written out from", async ({
      page,
      planner,
      facilityId,
    }) => {
      await openLocations(page, facilityId);
      await startCall(page);
      await planner.hears("Open departments");
      await planner.calls(["stay_silent"]);
      const languages = planner.utterances[0].matchAll(
        /name="languages\[\]"\s+(\w+)/g,
      );
      expect([...languages].map(([, code]) => code)).toEqual(["ta"]);
    });
  });
});

test.describe("an uploaded recording", () => {
  test("fills in the form that is open", async ({
    page,
    planner,
    model,
    read,
    facilityId,
  }) => {
    await openForm(page, read, facilityId, "nurses-homecare-form");
    planner.finds("Pulse is eighty four. Yes, save it.");
    await upload(page, 2_000);
    await expect(filly(page).getByRole("status")).toBeVisible();

    const step = await planner.asked();
    expect(model.offer).toBeNull();
    const told = step.items.map(({ content }) => content?.[0].text ?? "");
    expect(told.at(-1)).toBe("Pulse is eighty four. Yes, save it.");
    expect(step.items.at(-1)!.role).toBe("user");
    expect(told.at(-2)).toContain("Nobody is talking to you now");
    expect(told.join("\n")).toMatch(/pulse/i);
    // There is no microphone to turn off.
    await expect(
      filly(page).getByRole("button", { name: "Turn microphone off" }),
    ).toHaveCount(0);

    // An answer needs words in the recording that it comes from.
    const pulse = /(q\d+) "Pulse"/.exec(told.join("\n"))![1];
    const oxygen = /(q\d+) "SpO2"/.exec(told.join("\n"))![1];
    await planner.calls([
      "fill_form",
      {
        answers: [
          { id: pulse, values: [84], said: "pulse is eighty-four" },
          { id: oxygen, values: [97], said: "oxygen is fine" },
        ],
      },
    ]);
    expect(lastOf(await planner.asked())).toContain(
      `${oxygen} was left as it is`,
    );
    await expect(page.getByLabel("Pulse")).toHaveValue("84");
    await expect(page.getByLabel("SpO2")).toHaveValue("");

    // What is said in a recording is no yes to anything.
    const save = await planner.control(/button "(Save|Submit)/);
    await planner.calls(["press", save]);
    await planner.calls(["confirm"]);
    expect(lastOf(await planner.asked())).toMatch(/press/i);

    await planner.writes("The weight was not clear.");
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
    await expect(filly(page).getByRole("alert")).toHaveCount(0);
    await expect(
      filly(page).getByText("The weight was not clear."),
    ).toBeVisible();
  });

  test("is sent in few pieces, without its silence", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    planner.finds("One.", "Two.");
    await upload(page, 40_000);
    const words = lastOf(await planner.asked());
    expect(planner.utterances).toHaveLength(2);
    // Both are sent at once, and either can arrive first. The first is longer.
    const [one, two] = planner.utterances.map(({ length }) => length);
    expect(words).toBe(one > two ? "One. Two." : "Two. One.");
    await planner.calls(["stay_silent"]);
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
  });

  test("that is no use says why, and is not kept", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await upload(page, 0);
    await expect(filly(page).getByRole("alert")).toHaveText(
      /heard nobody speaking/,
    );
    await openMenu(page);
    await menu(page)
      .getByLabel("Upload audio file")
      .setInputFiles({
        name: "notes.mp3",
        mimeType: "audio/mpeg",
        buffer: Buffer.from("not a sound"),
      });
    await expect(filly(page).getByRole("alert")).toHaveText(
      /could not open that file/,
    );
    expect(planner.utterances).toHaveLength(0);
    await openHistory(page);
    await expect(recordings(page)).toHaveCount(0);
  });
});

test.describe("the recording history", () => {
  test.use({ choices: { mode: "plan" } });

  test("plays a call, uses it again and deletes it", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    // Nobody speaks in this one.
    await startCall(page);
    await page.waitForTimeout(500);
    await stop(page);
    await startCall(page);
    await planner.hears("Pulse 84", 2_000);
    await planner.calls(["stay_silent"]);
    await stop(page);
    // Long enough for the browser to write it down.
    await page.waitForTimeout(500);

    await page.reload();
    await openHistory(page);
    await expect(recordings(page)).toHaveCount(1);
    await expect(recordings(page)).toContainText(/0:0[2-9] · Finished/);
    await recordings(page).click();
    for (const [name, value] of [
      ["Segments", "1"],
      ["Source", "Call"],
      ["Mode", "Plan"],
      ["Session ID", "care1"],
    ])
      await expect(detail(page, name)).toHaveText(value);
    await menu(page).getByRole("button", { name: "Play" }).click();
    await expect
      .poll(async () =>
        Number(await menu(page).getByLabel("Position").inputValue()),
      )
      .toBeGreaterThan(500);
    await menu(page).getByRole("button", { name: "Pause" }).click();

    planner.finds("Pulse 84");
    const again = menu(page).getByRole("button", { name: "Process again" });
    const [{ width, height }, whole] = [
      (await again.boundingBox())!,
      (await menu(page).boundingBox())!,
    ];
    // On one line, however little room there is.
    expect(height).toBeLessThan(40);
    expect(width).toBeLessThan(whole.width);
    await again.click();
    expect(lastOf(await planner.asked())).toBe("Pulse 84");
    await planner.calls(["stay_silent"]);

    // Using it again does not keep it twice.
    await openHistory(page);
    await expect(recordings(page)).toHaveCount(1);
    await recordings(page).click();
    await menu(page).getByRole("button", { name: "Delete" }).click();
    const sure = menu(page).getByRole("alert");
    await expect(sure).toContainText("Delete this recording from this device?");
    await sure.getByRole("button", { name: "Cancel" }).click();
    await expect(recordings(page)).toHaveCount(1);
    await menu(page).getByRole("button", { name: "Delete" }).click();
    await sure.getByRole("button", { name: "Delete" }).click();
    await expect(recordings(page)).toHaveCount(0);
  });

  test("says which call was cut off, and clears them all", async ({
    page,
    planner,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    planner.finds("Pulse 84");
    await upload(page, 1_500);
    await planner.calls(["stay_silent"]);
    await startCall(page);
    await planner.hears("Pulse 84");
    await planner.asked();
    // A part is written every five seconds.
    await page.waitForTimeout(5_500);

    await page.reload();
    await openHistory(page);
    await expect(recordings(page)).toHaveCount(2);
    await expect(recordings(page).first()).toContainText("Not finished");
    await expect(recordings(page).last()).toContainText("· Finished");
    await menu(page).getByRole("button", { name: "Clear all" }).click();
    const sure = menu(page).getByRole("alert");
    await expect(sure).toContainText("Delete all 2 recordings");
    await sure.getByRole("button", { name: "Clear all" }).click();
    await expect(recordings(page)).toHaveCount(0);
  });

  test("asks before it uses one for another patient", async ({
    page,
    planner,
    read,
    facilityId,
  }) => {
    await openForm(page, read, facilityId, "nurses-homecare-form");
    planner.finds("Pulse 84");
    await upload(page, 1_500);
    await planner.calls(["stay_silent"]);

    const patient = page.url().match(/patient\/([^/]+)/)![1];
    const { results } = await read(
      `/encounter/?facility=${facilityId}&limit=50`,
    );
    const other = results.find((one) => one.patient.id !== patient)!;
    await page.goto(
      `/facility/${facilityId}/patient/${other.patient.id}/encounter/${other.id}/updates`,
    );
    await openHistory(page);
    await recordings(page).click();
    await expect(detail(page, "Source")).toHaveText("Uploaded file");
    await menu(page).getByRole("button", { name: "Process again" }).click();
    await expect(menu(page).getByRole("alert")).toContainText(
      "Another patient was open",
    );
    expect(planner.utterances).toHaveLength(1);
    planner.finds("Pulse 84");
    await menu(page).getByRole("button", { name: "Use it here" }).click();
    expect(lastOf(await planner.asked())).toBe("Pulse 84");
  });

  test.describe("where the site keeps none", () => {
    test.use({ settings: { FILLY_HISTORY: false } });
    test("is not there", async ({ page, planner, facilityId }) => {
      await openLocations(page, facilityId);
      await startCall(page);
      await planner.hears("Pulse 84");
      await planner.calls(["stay_silent"]);
      await stop(page);
      await openMenu(page);
      await page.waitForTimeout(300);
      await expect(
        menu(page).getByRole("button", { name: "Recording history" }),
      ).toHaveCount(0);
    });
  });

  test("forgets what is older than two days", async ({ page, facilityId }) => {
    await openLocations(page, facilityId);
    await upload(page, 0);
    await expect(filly(page).getByRole("alert")).toBeVisible();
    const add = (hours: number) =>
      page.evaluate(async (hours) => {
        const { id } = await fetch("/").then(() => ({ id: `r${hours}` }));
        const request = indexedDB.open("care_fillylive");
        await new Promise((done) => (request.onsuccess = done));
        const stores = ["recordings", "parts"];
        const transaction = request.result.transaction(stores, "readwrite");
        transaction.objectStore("recordings").put({
          id,
          userId: "someone else",
          startedAt: Date.now() - hours * 3_600_000,
        });
        transaction.objectStore("parts").put(new Blob(["sound"]), [id, 0]);
        await new Promise((done) => (transaction.oncomplete = done));
        request.result.close();
      }, hours);
    await add(47);
    await add(49);
    await page.reload();
    const kept = () =>
      page.evaluate(async () => {
        const request = indexedDB.open("care_fillylive");
        await new Promise((done) => (request.onsuccess = done));
        const all = request.result
          .transaction("parts")
          .objectStore("parts")
          .getAllKeys();
        await new Promise((done) => (all.onsuccess = done));
        request.result.close();
        return all.result.map((key) => (key as [string])[0]);
      });
    await expect.poll(kept).toEqual(["r47"]);
  });
});
