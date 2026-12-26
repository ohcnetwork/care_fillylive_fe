import { drawn, expect, filly, openLocations, startCall, test } from "./care";

test.beforeEach(async ({ page, facilityId }) => {
  await openLocations(page, facilityId);
  await startCall(page);
});

test("writes a value large, beside what it is about", async ({
  page,
  model,
}) => {
  await model.hears("which form is the lab");
  expect(
    await model.calls("answer", {
      title: "**Room** on this page",
      near: "Bio-Chemistry Lab",
    }),
  ).toBe("Written, and they can see it.");

  const card = filly(page).getByRole("status").filter({ hasText: "Room" });
  const value = card.getByText("Room", { exact: true });
  await expect(value).toHaveCSS("font-size", "40px");
  // By hand and straight on the page, not on a card.
  await expect(value).toHaveCSS("font-family", /Kalam/);
  await expect(card).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(card).toHaveCSS("box-shadow", "none");
  const lab = page.getByText("Bio-Chemistry Lab").first();
  const [there, here] = [await lab.boundingBox(), await card.boundingBox()];
  expect(Math.abs(there!.y - here!.y)).toBeLessThan(160);
  // The pen is at the card it has just written.
  const pen = (await drawn(page, "pen").boundingBox())!;
  expect(Math.abs(pen.x - here!.x - here!.width)).toBeLessThan(60);

  // What is said with it is on the card already.
  await model.says("It is a room.");
  await expect(filly(page).getByText("It is a room.")).toHaveCount(0);

  // The next question gets its own answer, and what is said shows again.
  await model.hears("how many are there");
  await model.calls("answer", { title: "**4** locations" });
  await expect(filly(page).getByText("locations")).toBeVisible();
  await expect(value).toHaveCount(0);
  await model.hears("thanks");
  await model.says("Which one should I open?");
  await expect(filly(page).getByText("Which one should I open?")).toBeVisible();
});

test("lays out what it was given", async ({ page, model }) => {
  await model.calls("answer", {
    title: "**2** waiting",
    lines: [
      { look: "point", text: "Next: Anjali Menon at **17:00**" },
      { look: "attention", text: "**No room** is free" },
      { look: "row", text: "Anjali Menon", details: ["35y F", "17:00"] },
      { look: "something else", text: "And a sentence." },
      { look: "text", text: "" },
    ],
  });

  const card = filly(page).getByRole("status").filter({ hasText: "waiting" });
  await expect(card).toContainText("Next: Anjali Menon at 17:00");
  await expect(card).not.toContainText("*");
  await expect(card.getByText("35y F")).toBeVisible();
  await expect(card).toContainText("And a sentence.");

  // Once it is moved, what was under it can be used, and what is under it now
  // does not shine through.
  const { x, y, width, height } = (await card.boundingBox())!;
  const words = (await page.getByText("Pharmacy").first().boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(words.x + width / 2, words.y + height / 2);
  await page.mouse.up();
  await expect
    .poll(async () => Math.round((await card.boundingBox())!.x))
    .toBe(Math.round(words.x));
  await expect(card).toHaveAttribute("data-over");
  await filly(page).getByRole("button", { name: "Clear drawings" }).click();
  await expect(card).toHaveCount(0);
});

test("never writes a question of its own", async ({ page, model }) => {
  for (const writing of [
    { title: "Which ward do you mean?" },
    {
      title: "I couldn't find that.",
      lines: [{ look: "attention", text: "What should I open?" }],
    },
  ])
    expect(await model.calls("answer", writing)).toContain(
      "a question to them is not an answer",
    );
  await expect(filly(page).getByRole("status")).not.toContainText("?");
  await expect(drawn(page, "pen")).toBeHidden();
});

test("clears the page under it only where it covers something", async ({
  page,
  model,
}) => {
  const card = (text: string) =>
    filly(page).getByRole("status").filter({ hasText: text });
  await model.calls("answer", { title: "**4** locations" });
  await expect(card("locations")).toBeVisible();
  await expect(card("locations")).not.toHaveAttribute("data-over");

  await page.evaluate(() => {
    const full = document.createElement("p");
    full.textContent = "A page without an empty spot. ".repeat(400);
    full.style.cssText = "position: fixed; inset: 0; z-index: 50";
    document.body.append(full);
  });
  await model.hears("and how many are free");
  await model.calls("answer", { title: "**2** are free" });
  await expect(card("are free")).toHaveAttribute("data-over");
});

test("fits on a phone, and writes where there is nothing to point at", async ({
  page,
  model,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await model.calls("answer", {
    lines: [
      {
        look: "text",
        text: "They have had a cough and a fever for a week, and it is down as bronchitis.",
      },
    ],
    near: "Not on this page",
  });
  const card = filly(page).getByRole("status").filter({ hasText: "cough" });
  await expect(card).toBeVisible();
  const { x, width } = (await card.boundingBox())!;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(390);

  expect(await model.calls("answer", { title: " " })).toContain(
    "needs a title or lines",
  );
});

test.describe("when nothing is spoken", () => {
  test.use({ choices: { speaks: false } });

  test("an answer on the screen is the end of it", async ({ page, model }) => {
    const replies = async () =>
      (await model.sent()).filter(({ type }) => type === "response.create")
        .length;
    await model.calls("look");
    await expect.poll(replies).toBe(1);
    await model.calls("answer", { title: "**4** locations" });
    await page.waitForTimeout(500);
    expect(await replies()).toBe(1);
  });
});
