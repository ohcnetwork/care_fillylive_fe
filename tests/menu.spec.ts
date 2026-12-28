import type { Page } from "@playwright/test";

import {
  catchSaves,
  expect,
  filly,
  openForm,
  openLocations,
  reachSave,
  startCall,
  status,
  test,
} from "./care";
import { audioFile } from "./voice";

const menu = (page: Page) =>
  filly(page).getByRole("dialog", { name: "Filly's menu" });

async function openMenu(page: Page) {
  await filly(page)
    .getByRole("button", { name: "Talk to Filly" })
    .click({ button: "right" });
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

  test("opens with a right click or the keyboard, and closes again", async ({
    page,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await openMenu(page);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();

    await filly(page).getByRole("button", { name: "Filly's menu" }).focus();
    await page.keyboard.press("Enter");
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

  test("has a button for the keyboard, not for the mouse", async ({
    page,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    const button = filly(page).getByRole("button", { name: "Filly's menu" });
    const start = filly(page).getByRole("button", { name: "Talk to Filly" });
    await start.hover();
    await expect(button).toHaveCSS("opacity", "0");
    await expect(button).toHaveCSS("pointer-events", "none");
    await start.focus();
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("opacity", "1");
  });

  test.describe("on a phone", () => {
    test.use({ hasTouch: true, isMobile: true });
    test("always shows its button", async ({ page, facilityId }) => {
      await openLocations(page, facilityId);
      await expect(
        filly(page).getByRole("button", { name: "Filly's menu" }),
      ).toHaveCSS("opacity", "1");
    });
  });

  test("lists the microphones right away, or says what is in the way", async ({
    page,
    facilityId,
  }) => {
    // The browser names none until one was allowed. Then it has two, and the
    // default is offered as well.
    await page.addInitScript(() => {
      const { mediaDevices } = navigator;
      const list = mediaDevices.enumerateDevices.bind(mediaDevices);
      let isAllowed = false;
      mediaDevices.enumerateDevices = async () =>
        isAllowed ? list() : ([{ kind: "audioinput", deviceId: "" }] as never);
      const open = mediaDevices.getUserMedia.bind(mediaDevices);
      mediaDevices.getUserMedia = async (constraints) => {
        if (document.body.dataset.blocked)
          throw new DOMException("", "NotAllowedError");
        const stream = await open(constraints);
        isAllowed = true;
        return stream;
      };
    });
    await openLocations(page, facilityId);
    const microphones = menu(page)
      .getByRole("group", { name: "Microphone" })
      .getByRole("radio");
    const setBlocked = (blocked: string) =>
      page.evaluate((is) => void (document.body.dataset.blocked = is), blocked);

    await setBlocked("yes");
    await openMenu(page);
    await expect(menu(page).getByRole("alert")).toContainText(
      "Filly needs your microphone",
    );
    await setBlocked("");
    await menu(page).getByRole("button", { name: "Try again" }).click();
    await expect(microphones).toHaveCount(3);
    await expect(menu(page).getByRole("alert")).toHaveCount(0);

    await page.reload();
    await openMenu(page);
    await expect(microphones.first()).toBeChecked();
    await expect(microphones).toHaveCount(3);
  });

  test("sets the language that is expected", async ({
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
    await startCall(page, model);
    expect(model.languages()).toEqual(["hi"]);
    const { instructions } = await model.asked();
    expect(instructions).toContain("Expect Hindi, often mixed with English.");
    await stop(page);

    await page.reload();
    await openMenu(page);
    await expect(menu(page).getByLabel("Hindi")).toBeChecked();
    await menu(page).getByLabel("Detect it").check();
    await page.keyboard.press("Escape");
    await startCall(page, model);
    expect(model.languages()).toEqual(["en", "hi", "ml", "ta"]);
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
});

test.describe("an uploaded recording", () => {
  test("fills in the form that is open", async ({
    page,
    model,
    read,
    facilityId,
  }) => {
    await openForm(page, read, facilityId, "nurses-homecare-form");
    model.finds("Pulse is eighty four. Yes, save it.");
    await upload(page, 2_000);
    await expect(filly(page).getByRole("status")).toBeVisible();

    const step = await model.asked();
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
    const result = await model.calls("fill_form", {
      answers: [
        { id: pulse, values: [84], said: "pulse is eighty-four" },
        { id: oxygen, values: [97], said: "oxygen is fine" },
      ],
    });
    expect(result).toContain(`${oxygen} was left as it is`);
    await expect(page.getByLabel("Pulse")).toHaveValue("84");
    await expect(page.getByLabel("SpO2")).toHaveValue("");

    // What is said in a recording is no yes to anything.
    const save = await model.control(/button "(Save|Submit)/);
    await model.calls("press", save);
    expect(await model.calls("confirm")).toMatch(/press/i);

    await model.writes("The weight was not clear.");
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
    await expect(filly(page).getByRole("alert")).toHaveCount(0);
    await expect(
      filly(page).getByText("The weight was not clear."),
    ).toBeVisible();
  });

  test("goes on after Yes is pressed while Filly is still at it", async ({
    page,
    model,
    facilityId,
  }) => {
    const saves = await catchSaves(page);
    await openLocations(page, facilityId);
    model.finds("Add a ward called Ward Seven.");
    await upload(page, 2_000);
    await reachSave(model);
    await model.asked();
    await filly(page).getByRole("button", { name: "Yes" }).click();
    await expect.poll(() => saves.length).toBe(1);
    await expect
      .poll(() => model.last())
      .toContain("The clinician pressed Yes on the screen.");
    await model.decides(["stay_silent"]);
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
  });

  test("is sent in few pieces, without its silence", async ({
    page,
    model,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    model.finds("One.", "Two.");
    await upload(page, 40_000);
    const words = await model.last();
    expect(model.utterances).toHaveLength(2);
    // Both are sent at once, and either can arrive first. The first is longer.
    const [one, two] = model.utterances.map(({ length }) => length);
    expect(words).toBe(one > two ? "One. Two." : "Two. One.");
    await model.decides(["stay_silent"]);
    await expect(
      filly(page).getByRole("button", { name: "Talk to Filly" }),
    ).toBeVisible();
  });

  test("that is no use says why, and is not kept", async ({
    page,
    model,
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
    expect(model.utterances).toHaveLength(0);
    await openHistory(page);
    await expect(recordings(page)).toHaveCount(0);
  });
});

test.describe("the recording history", () => {
  test("keeps only the speech in a call, to play, use again or delete", async ({
    page,
    model,
    read,
    facilityId,
  }) => {
    await openForm(page, read, facilityId, "nurses-homecare-form");
    // Nobody speaks in this one.
    await startCall(page);
    await page.waitForTimeout(500);
    await stop(page);
    await startCall(page);
    await model.hears("Pulse 84", 1_000);
    await model.decides(["stay_silent"]);
    await page.waitForTimeout(6_000);
    await model.hears("SpO2 97", 1_000);
    await expect(status(page)).toHaveText(/^(Thinking|Still waiting)/);
    await model.decides(["stay_silent"]);
    await expect(status(page)).toHaveText("Listening");
    await stop(page);
    // Long enough for the browser to write it down.
    await page.waitForTimeout(500);

    await page.reload();
    await openHistory(page);
    await expect(recordings(page)).toHaveCount(1);
    // Twice a second, with a little around each. The call took over eight.
    await expect(recordings(page)).toContainText(/0:0[3-5] · Finished/);
    await recordings(page).click();
    for (const [name, value] of [
      ["Segments", "2"],
      ["Source", "Call"],
      // Medispeak's own, not CARE's.
      ["Session ID", "s1"],
    ])
      await expect(detail(page, name)).toHaveText(value);
    // One sound, from the first thing said to the last.
    const length = () =>
      menu(page)
        .locator("audio")
        .evaluate((audio: HTMLAudioElement) => audio.duration);
    await expect.poll(length).toBeGreaterThan(3);
    expect(await length()).toBeLessThan(6);
    await menu(page).getByRole("button", { name: "Play" }).click();
    await expect
      .poll(async () =>
        Number(await menu(page).getByLabel("Position").inputValue()),
      )
      .toBeGreaterThan(2_500);
    await menu(page).getByRole("button", { name: "Pause" }).click();

    model.finds("Pulse 84");
    const again = menu(page).getByRole("button", { name: "Process again" });
    const [{ width, height }, whole] = [
      (await again.boundingBox())!,
      (await menu(page).boundingBox())!,
    ];
    // On one line, however little room there is.
    expect(height).toBeLessThan(40);
    expect(width).toBeLessThan(whole.width);
    await again.click();
    expect(await model.last()).toBe("Pulse 84");
    await model.decides(["stay_silent"]);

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

  test("offers to use again only what was said with a form open", async ({
    page,
    model,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    await model.hears("Open the overview tab");
    await model.decides(["stay_silent"]);
    await stop(page);
    await openHistory(page);
    await recordings(page).click();
    await expect(
      menu(page).getByRole("button", { name: "Delete" }),
    ).toBeVisible();
    await expect(
      menu(page).getByRole("button", { name: "Process again" }),
    ).toHaveCount(0);
  });

  test("keeps what was said just before the call was stopped", async ({
    page,
    model,
    read,
    facilityId,
  }) => {
    await openForm(page, read, facilityId, "nurses-homecare-form");
    await startCall(page);
    model.finds("Pulse 84");
    await model.talk();
    await stop(page);
    await page.waitForTimeout(500);
    await openHistory(page);
    await expect(recordings(page)).toHaveCount(1);
    // Filly did nothing with it, so there is reason to use it again.
    await expect(recordings(page)).toContainText("Not finished");
    model.finds("Pulse 84");
    await recordings(page).click();
    await menu(page).getByRole("button", { name: "Process again" }).click();
    expect(await model.last()).toBe("Pulse 84");
    await model.decides(["stay_silent"]);
    await openHistory(page);
    await expect(recordings(page)).toContainText("· Finished");
  });

  test("says when a call was stopped before Filly was done", async ({
    page,
    model,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    await startCall(page);
    await model.hears("Open the overview tab");
    await model.asked();
    await stop(page);
    await openHistory(page);
    await expect(recordings(page)).toContainText("Not finished");
  });

  test("says which call was cut off, and clears them all", async ({
    page,
    model,
    facilityId,
  }) => {
    await openLocations(page, facilityId);
    model.finds("Pulse 84");
    await upload(page, 1_500);
    await model.decides(["stay_silent"]);
    await startCall(page);
    await model.hears("Pulse 84");
    await expect(status(page)).toHaveText(/^(Thinking|Still waiting)/);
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
    model,
    read,
    facilityId,
  }) => {
    await openForm(page, read, facilityId, "nurses-homecare-form");
    model.finds("Pulse 84");
    await upload(page, 1_500);
    await model.decides(["stay_silent"]);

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
    expect(model.utterances).toHaveLength(1);
    model.finds("Pulse 84");
    await menu(page).getByRole("button", { name: "Use it here" }).click();
    expect(await model.last()).toBe("Pulse 84");
  });

  test.describe("where the site keeps none", () => {
    test.use({ settings: { FILLY_HISTORY: false } });
    test("is not there", async ({ page, model, facilityId }) => {
      await openLocations(page, facilityId);
      await startCall(page);
      await model.hears("Pulse 84");
      await model.decides(["stay_silent"]);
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
