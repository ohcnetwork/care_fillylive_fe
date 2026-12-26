import {
  drawn,
  expect,
  filly,
  openForm,
  openLocations,
  startCall,
  test,
} from "./care";

test.beforeEach(async ({ page, model, facilityId }) => {
  await openLocations(page, facilityId);
  await startCall(page, model);
});

test("draws on words and controls, and types beside them", async ({
  page,
  model,
}) => {
  const add = page.getByRole("button", { name: "Add Location" });
  const result = await model.calls("draw", {
    marks: [
      {
        shape: "box",
        on: await model.ref(/button "Add Location"/),
        text: "Press this\nto add a ward",
      },
      { shape: "underline", on: "Bio-Chemistry Lab", near: "Type" },
      { shape: "note", at: [40, 75], text: "Written anywhere" },
    ],
  });

  expect(result).toBe("3 drawn, and they can see it.");
  await expect(drawn(page, "ink")).toHaveCount(3);
  // A pen for writing. For everything else it is a mouse.
  await expect(drawn(page, "pen")).toBeVisible();
  await expect(drawn(page, "mouse")).toBeHidden();
  const note = filly(page).getByRole("note").first();
  await expect(note).toContainText("Press this to add a ward");
  const [there, here] = [await add.boundingBox(), await note.boundingBox()];
  expect(Math.abs(there!.y - here!.y)).toBeLessThan(120);

  // Ink never gets in the way of the page.
  await add.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(drawn(page, "ink").first()).toBeHidden();
});

test("draws and writes in the colour that was asked for", async ({
  page,
  model,
}) => {
  const box = (colour?: string) =>
    model.calls("draw", {
      marks: [{ shape: "box", on: "Bio-Chemistry Lab", near: "Type", colour }],
    });
  const inks = drawn(page, "ink");
  const pen = drawn(page, "pen");

  expect(await box("orange")).toBe("1 drawn, and they can see it.");
  await expect(pen).toHaveCSS("fill", "rgb(255, 165, 0)");
  await box("dark green");
  await expect(pen).toHaveCSS("fill", "rgb(0, 100, 0)");
  await box();
  await expect(pen).not.toHaveCSS("fill", "rgb(0, 100, 0)");
  expect(await box("the usual")).toContain('"the usual" is not a CSS colour');
  await expect(inks).toHaveCount(3);
  await expect(inks.nth(0)).toHaveCSS("color", "rgb(255, 165, 0)");
  await expect(inks.nth(1)).toHaveCSS("color", "rgb(0, 100, 0)");

  // On a light colour the cross turns dark.
  const last = filly(page).getByRole("status").filter({ hasText: "3 wards" });
  const cross = last.getByRole("button", { name: "Dismiss" });
  for (const [colour, back, front] of [
    ["#7c3aed", "rgb(124, 58, 237)", "rgb(255, 255, 255)"],
    ["yellow", "rgb(255, 255, 0)", "rgb(0, 0, 0)"],
  ]) {
    await model.decides(["answer", { title: "**3** wards", colour }]);
    await expect(last).toHaveCSS("color", back);
    await expect(cross).toHaveCSS("background-color", back);
    await expect(cross).toHaveCSS("color", front);
    await model.hears("In another colour.");
  }
});

test("asks which one when the words are there more than once", async ({
  page,
  model,
}) => {
  const twice = await model.calls("draw", {
    marks: [{ shape: "box", on: "Pharmacy" }],
  });
  expect(twice).toMatch(/^Nothing was drawn\.[^]*on the screen 2 times/);
  const nowhere = await model.calls("draw", {
    marks: [{ shape: "box", on: "armac" }],
  });
  expect(nowhere).toContain('"armac" is not on the screen');
  await expect(drawn(page, "ink")).toHaveCount(0);
});

test("writes next to the words it is about", async ({ page, model }) => {
  await model.calls("draw", {
    marks: [{ shape: "note", near: "Bio-Chemistry Lab", text: "Closed" }],
  });
  const note = (await filly(page).getByRole("note").boundingBox())!;
  const lab = page.getByText("Bio-Chemistry Lab").first();
  const words = (await lab.boundingBox())!;
  expect(Math.abs(note.y - words.y)).toBeLessThan(120);
  expect(Math.abs(note.x - words.x)).toBeLessThan(300);
});

test("draws a picture in one piece", async ({ page, model }) => {
  const paths = [
    "M10 50a40 40 0 1 0 80 0a40 40 0 1 0 -80 0",
    "M35 40v5",
    "M65 40v5",
    "M30 60Q50 80 70 60",
  ];
  const draw = (mark: object) => model.calls("draw", { marks: [mark] });

  expect(await draw({ shape: "picture", paths })).toBe(
    "1 drawn, and they can see it.",
  );
  const picture = filly(page).getByRole("note");
  await expect(picture).toHaveCount(1);
  await expect(picture).toHaveText("");
  await expect(picture.locator("path[pathLength]")).toHaveCount(4);

  // Loose shapes never fit together, so they are not taken.
  expect(await draw({ shape: "box", at: [50, 50] })).toContain(
    "use one picture",
  );
  expect(await draw({ shape: "picture", paths: ["a face"] })).toContain(
    "needs paths",
  );
  await expect(picture).toHaveCount(1);
});

test("wipes it off on request, by hand and on a new page", async ({
  page,
  model,
}) => {
  const mark = { shape: "note", at: [[30, 30]], text: "Hello" };
  const notes = filly(page).getByRole("note");

  await model.calls("draw", { marks: [mark, mark] });
  await expect(notes).toHaveCount(2);
  // Its button is only there under the mouse.
  const dismiss = notes.first().getByRole("button", { name: "Dismiss" });
  await expect(dismiss).toHaveCSS("opacity", "0");
  const { x, y } = (await notes.first().boundingBox())!;
  await page.mouse.move(x + 10, y + 10);
  await expect(dismiss).toHaveCSS("opacity", "1");
  await dismiss.click();
  await expect(notes).toHaveCount(1);
  await model.calls("clear_drawings");
  await expect(notes).toHaveCount(0);

  await model.calls("draw", { marks: [mark] });
  await filly(page).getByRole("button", { name: "Clear drawings" }).click();
  await expect(notes).toHaveCount(0);

  await model.calls("draw", { marks: [mark] });
  await expect(notes).toHaveCount(1);
  await page.getByRole("link", { name: "Devices" }).click();
  await expect(notes).toHaveCount(0);
});

test("writes on an empty spot, and fades by itself", async ({
  page,
  model,
}) => {
  const text = "Four locations here";
  await model.calls("draw", { marks: [{ shape: "note", text }] });
  const note = filly(page).getByRole("note");
  await expect(note).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(note.locator("img")).toHaveCount(0);

  const spot = (await note.boundingBox())!;
  const covered = await page.evaluate(({ x, y, width, height }) => {
    const walker = document.createTreeWalker(document.body, 4);
    const range = document.createRange();
    const words: string[] = [];
    while (walker.nextNode()) {
      const { data, parentElement } = walker.currentNode as Text;
      const isPage = !parentElement!.closest(
        ".care-fillylive-container, script, style",
      );
      if (!data.trim() || !isPage) continue;
      range.selectNodeContents(walker.currentNode);
      for (const rect of range.getClientRects())
        if (
          rect.left < x + width &&
          rect.right > x &&
          rect.top < y + height &&
          rect.bottom > y
        )
          words.push(data);
    }
    return words;
  }, spot);
  expect(covered).toEqual([]);

  // Waits longer for the mouse. Then it goes.
  const fade = note.locator("xpath=..");
  const state = () =>
    fade.evaluate((element) => element.getAnimations()[0].playState);
  expect(await state()).toBe("running");
  await page.mouse.move(spot.x + 10, spot.y + 10);
  await expect.poll(state).toBe("paused");
  await page.mouse.move(400, 300);
  await expect.poll(state).toBe("running");
  await fade.evaluate((element) => element.getAnimations()[0].finish());
  await expect(note).toHaveCount(0);
});

test("follows what it was drawn on", async ({
  page,
  model,
  read,
  facilityId,
}) => {
  await openForm(page, read, facilityId, "nurses-homecare-form");
  await startCall(page, model);
  await model.calls("draw", {
    marks: [{ shape: "box", on: "Visit Duration" }],
  });
  const box = drawn(page, "ink");
  const before = (await box.boundingBox())!;
  const words = page.locator("label", { hasText: /^Visit Duration$/ });
  const wasAt = (await words.boundingBox())!;
  await page.mouse.move(600, 500);
  await page.mouse.wheel(0, 120);
  await expect
    .poll(async () => (await words.boundingBox())!.y)
    .toBeLessThan(wasAt.y);
  await expect
    .poll(async () => {
      const moved = (await box.boundingBox())!.y - before.y;
      return Math.round(moved - ((await words.boundingBox())!.y - wasAt.y));
    })
    .toBe(0);
});

test("what it writes can be put anywhere, and stays there", async ({
  page,
  model,
  read,
  facilityId,
}) => {
  await openForm(page, read, facilityId, "nurses-homecare-form");
  await startCall(page, model);
  await model.calls("draw", {
    marks: [{ shape: "arrow", on: "Visit Duration", text: "How long it was" }],
  });
  const note = filly(page).getByRole("note");
  const arrow = drawn(page, "ink");
  const line = () => arrow.getAttribute("d");
  const before = (await note.boundingBox())!;
  const lineBefore = await line();
  const fade = note.locator("xpath=..");
  const age = () =>
    fade.evaluate((element) => Number(element.getAnimations()[0].currentTime));
  await expect.poll(age).toBeGreaterThan(800);

  await page.mouse.move(before.x + 20, before.y + 12);
  await page.mouse.down();
  await page.mouse.move(620, 512, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => note.boundingBox())
    .toMatchObject({ x: 600, y: 500, height: before.height });
  const at = await note.boundingBox();
  await expect(filly(page).getByText("Note moved: ")).toBeAttached();
  expect(await line()).not.toBe(lineBefore);
  expect(await age()).toBeLessThan(800);

  // The page scrolls under it, and what it points at may leave the screen.
  await page.mouse.wheel(0, 3_000);
  await expect.poll(line).toBe("");
  await expect(note).toBeVisible();
  expect(await note.boundingBox()).toEqual(at);

  // It never leaves the screen, and the keyboard moves it too.
  await page.mouse.move(620, 512);
  await page.mouse.down();
  await page.mouse.move(-200, -200, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => note.boundingBox()).toMatchObject({ x: 8, y: 8 });
  await expect(filly(page).getByText("Note moved: Top left")).toBeAttached();
  await note.getByRole("button", { name: "Move" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => note.boundingBox()).toMatchObject({ x: 23, y: 23 });
  await expect(filly(page).getByRole("status").first()).toBeVisible();
});
