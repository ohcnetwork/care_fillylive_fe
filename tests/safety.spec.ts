import type { Page } from "@playwright/test";

import {
  API_URL,
  catchSaves,
  drawn,
  expect,
  filly,
  openLocations,
  reachSave,
  startCall,
  test,
} from "./care";
import type { Model } from "./model";

/** Adds something to CARE's page that saves the moment it is used. */
async function addToPage(page: Page, html: string, event: string, delay = 0) {
  await page.evaluate(
    ({ html, event, delay, url }) => {
      const main = document.querySelector("main")!;
      main.insertAdjacentHTML("afterbegin", html);
      const element = main.firstElementChild!;
      element.addEventListener(event, () =>
        setTimeout(async () => {
          const response = await fetch(url, { method: "PUT", body: "{}" });
          const { detail = "saved" } = await response.json();
          element.setAttribute("data-outcome", detail);
        }, delay),
      );
    },
    { html, event, delay, url: `${API_URL}/api/v1/facility/f/location/l/` },
  );
}

test.beforeEach(async ({ page, facilityId }) => {
  await openLocations(page, facilityId);
});

test("saves only after a spoken yes", async ({ page, model }) => {
  const saves = await catchSaves(page);
  await startCall(page, model);

  expect(await reachSave(model)).toContain("Not pressed yet");
  const card = filly(page).getByRole("alert");
  await expect(card).toContainText("Press “Create”?");

  // The model claiming a yes is not enough; the clinician has to say it.
  expect(await model.calls("confirm")).toContain("has not answered yet");
  expect(saves).toHaveLength(0);

  await model.answers("അതെ, സേവ് ചെയ്തോളൂ");
  const result = await model.calls("confirm");
  expect(result).toContain("CARE accepted the change");
  expect(saves).toHaveLength(1);
  expect(saves[0]).toMatchObject({ name: "Ward Seven", form: "wa" });
  await expect(card).toBeHidden();
});

for (const [kind, answers] of [
  [
    "a question",
    ["is it saved?", "is that ok", "okay?", "हाँ?", "क्या हो रहा है"],
  ],
  [
    "a no or a change",
    [
      "yes but change the name",
      "correct that",
      "no",
      "yes no wait",
      "the patient said okay to the surgery",
      "ശരിയല്ല",
    ],
  ],
] as const)
  test(`does not take ${kind} for a yes`, async ({ page, model }) => {
    // Each answer is spoken out, and there are many.
    test.slow();
    const saves = await catchSaves(page);
    await startCall(page, model);
    await reachSave(model);
    for (const words of answers) {
      await model.answers(words);
      expect(await model.calls("confirm"), words).toContain("not a plain yes");
    }
    expect(saves).toHaveLength(0);
  });

test.describe("after being asked to save", () => {
  /** The clinician asks, and the model presses. Returns once the card is up. */
  async function askToSave(model: Model, words: string) {
    await model.calls("press", await model.control(/button "Add Location"/));
    await model.calls("fill", {
      fields: [
        { ref: await model.ref(/textbox "Name"/), value: "Ward Seven" },
        { ref: await model.ref(/combobox "Location Form"/), value: "Ward" },
      ],
    });
    await model.hears(words);
    return model.asks("press", await model.control(/button "Create"/));
  }
  const cardOf = (page: Page) => filly(page).getByRole("alert");
  const COUNTING = "Pressing “Create” in 3s";

  test("saves by itself after a countdown, once", async ({ page, model }) => {
    const saves = await catchSaves(page);
    await startCall(page, model);
    const press = await askToSave(model, "save it");
    await expect(cardOf(page)).toContainText(COUNTING);
    // It runs down at the tip of Filly's mouse, which points at the button.
    const timer = drawn(page, "timer");
    await expect(timer).toHaveText("2");
    const create = (await page
      .getByRole("button", { name: "Create" })
      .boundingBox())!;
    const { x, y, width, height } = (await timer.boundingBox())!;
    expect(Math.abs(x - create.x - create.width / 2)).toBeLessThan(60);
    expect(Math.abs(y - create.y - create.height / 2)).toBeLessThan(60);
    // The button is in a corner of the screen, and the timer still fits.
    expect(x + width).toBeLessThanOrEqual(1366);
    expect(y + height).toBeLessThanOrEqual(768);
    await expect(timer).toHaveText("1");
    expect(saves).toHaveLength(0);
    expect(await model.answerTo(press)).toContain("CARE accepted the change");
    expect(saves).toHaveLength(1);
    await expect(cardOf(page)).toBeHidden();
    await expect(timer).toBeHidden();

    // Those words are used up. Another save needs asking for again.
    await page.getByRole("button", { name: "Add Location" }).click();
    await model.calls("look");
    await model.calls("fill", {
      fields: [{ ref: await model.ref(/textbox "Name"/), value: "Eight" }],
    });
    const button = await model.control(/button "Create"/);
    expect(await model.calls("press", button)).toMatch(/^Not pressed yet/);
    expect(saves).toHaveLength(1);
  });

  test("waits for a yes once the clinician speaks", async ({ page, model }) => {
    const saves = await catchSaves(page);
    await startCall(page, model);
    const press = await askToSave(model, "save it");
    await expect(cardOf(page)).toContainText(COUNTING);
    await model.hears("hold on");
    expect(await model.answerTo(press)).toContain("The clinician interrupted");
    await expect(cardOf(page)).toContainText("Press “Create”?");
    await page.waitForTimeout(3_200);
    expect(saves).toHaveLength(0);

    await model.answers("yes");
    expect(await model.calls("confirm")).toContain("CARE accepted the change");
    expect(saves).toHaveLength(1);
  });

  test("waits for a yes once the mouse moves", async ({ page, model }) => {
    const saves = await catchSaves(page);
    await startCall(page, model);
    await askToSave(model, "save it");
    await expect(cardOf(page)).toContainText(COUNTING);
    await page.mouse.move(300, 300);
    await page.mouse.move(400, 400, { steps: 5 });
    await expect(cardOf(page)).toContainText("Press “Create”?");
    await expect(drawn(page, "timer")).toBeHidden();
    // The question is right beside the button.
    const create = (await page
      .getByRole("button", { name: "Create" })
      .boundingBox())!;
    const card = (await cardOf(page).boundingBox())!;
    expect(create.y - card.y - card.height).toBeLessThan(120);
    await page.waitForTimeout(3_200);
    expect(saves).toHaveLength(0);

    await model.calls("decline");
    await expect(cardOf(page)).toBeHidden();
  });

  test("stops for Cancel, until it is asked again", async ({ page, model }) => {
    const saves = await catchSaves(page);
    await startCall(page, model);
    const press = await askToSave(model, "save it");
    await filly(page).getByRole("button", { name: "Cancel" }).click();
    expect(await model.answerTo(press)).toContain("Leave it");
    await expect(cardOf(page)).toBeHidden();
    await page.waitForTimeout(3_200);
    expect(saves).toHaveLength(0);

    await model.hears("okay submit now");
    const button = await model.control(/button "Create"/);
    expect(await model.calls("press", button)).toContain("CARE accepted");
    expect(saves).toHaveLength(1);
  });

  test("only asks when they did not ask to save", async ({ page, model }) => {
    const saves = await catchSaves(page);
    await startCall(page, model);
    await askToSave(model, "name is ward seven");
    await expect(cardOf(page)).toContainText("Press “Create”?");
    const button = await model.control(/button "Create"/);
    for (const words of [
      "don't save it yet",
      "വേണ്ട, സേവ് ചെയ്യരുത്",
      "सेव मत करो",
    ]) {
      await model.hears(words);
      const answer = await model.calls("press", button);
      expect(answer, words).toMatch(/^Not pressed yet/);
    }
    expect(saves).toHaveLength(0);
  });

  for (const words of [
    "create it",
    "सेव कर दो",
    "സേവ് ചെയ്യൂ",
    "சேமிக்கவும்",
    "ಸೇವ್ ಮಾಡಿ",
    "सेव्ह करा",
  ])
    test(`counts down for “${words}”`, async ({ page, model }) => {
      await catchSaves(page);
      await startCall(page, model);
      await askToSave(model, words);
      await expect(cardOf(page)).toContainText(COUNTING);
    });

  test("counts down for a draft only when that is named", async ({
    page,
    model,
  }) => {
    await startCall(page, model);
    await page.evaluate(() =>
      document
        .querySelector("main")!
        .insertAdjacentHTML(
          "afterbegin",
          "<button>Discard</button><button>Resume</button>",
        ),
    );
    await model.calls("look");
    for (const name of ["Discard", "Resume"]) {
      const button = await model.control(new RegExp(`button "${name}"`));
      for (const words of ["save it", `don't ${name.toLowerCase()} it`]) {
        await model.hears(words);
        const answer = await model.calls("press", button);
        expect(answer, words).toMatch(/^Not pressed yet/);
      }
      await model.hears(`${name} it`);
      const press = await model.asks("press", button);
      await expect(cardOf(page)).toContainText(`Pressing “${name}” in 3s`);
      await model.hears("hold on");
      await model.answerTo(press);
    }
  });

  test("counts down only for everyday steps", async ({ page, model }) => {
    // One question after the other, for five buttons.
    test.slow();
    const saves = await catchSaves(page);
    await startCall(page, model);
    await addToPage(page, "<button>Rebalance</button>", "click");
    await page.evaluate(() =>
      document.querySelector("main")!.insertAdjacentHTML(
        "afterbegin",
        `<button>Save and complete</button><button>Mark as Completed</button>
           <button data-variant="destructive">Save anyway</button>
           <button data-variant="destructive">Discard all</button>`,
      ),
    );
    await model.calls("look");
    for (const name of [
      "Save and complete",
      "Mark as Completed",
      "Save anyway",
      "Discard all",
      "Rebalance",
    ]) {
      await model.hears("save, discard and complete it");
      const button = await model.control(new RegExp(`button "${name}"`));
      const answer = await model.calls("press", button);
      expect(answer, name).toMatch(/^(Not pressed yet|On hold)/);
    }
    await page.waitForTimeout(3_200);
    expect(saves).toHaveLength(0);
  });

  for (const [who, off] of [
    ["the site", { settings: { FILLY_COUNTDOWN: 0 } }],
    ["the clinician", { choices: { saving: "say_yes" } }],
  ] as const)
    test.describe(`where ${who} turned the countdown off`, () => {
      test.use(off);
      test("always asks", async ({ page, model }) => {
        const saves = await catchSaves(page);
        await startCall(page, model);
        const press = await askToSave(model, "save it");
        expect(await model.answerTo(press)).toMatch(/^Not pressed yet/);
        await expect(cardOf(page)).toContainText("Press “Create”?");
        expect(saves).toHaveLength(0);
      });
    });
});

test("saves when Yes is pressed, with CARE's dialog still open", async ({
  page,
  model,
}) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await reachSave(model);

  await filly(page).getByRole("button", { name: "Yes" }).click();
  await expect.poll(() => saves.length).toBe(1);
  // Until then, the model is still waited for with what came before.
  await expect
    .poll(() => model.last())
    .toMatch(/pressed Yes on the screen[^]*CARE accepted the change/);
  expect(await model.summary()).toBe(
    "The clinician pressed Yes. Pressed: Create. CARE accepted the change.",
  );
});

test("leaves it when No is pressed", async ({ page, model }) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await reachSave(model);

  await filly(page).getByRole("button", { name: "No" }).click();
  await expect(filly(page).getByRole("alert")).toBeHidden();
  await expect(page.getByRole("dialog")).toBeVisible();
  await model.answers("yes");
  await model.asked();
  expect(await model.summary()).toBe("The clinician pressed No.");
  expect(await model.calls("confirm")).toContain("Nothing is waiting");
  expect(saves).toHaveLength(0);
});

test("never claims a save that CARE refused", async ({ page, model }) => {
  await catchSaves(page, 400);
  await startCall(page, model);
  await reachSave(model);
  await model.answers("yes");

  const result = await model.calls("confirm");
  expect(result).toContain("CARE REJECTED the change");
  expect(result).not.toContain("accepted");
});

test("asks for a press when the yes could not be written out", async ({
  page,
  model,
}) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await reachSave(model);
  await model.answers(null);

  expect(await model.calls("confirm")).toContain("press Yes on the screen");
  expect(saves).toHaveLength(0);
  await expect(filly(page).getByRole("alert")).toBeVisible();
});

test("keeps asking when the page is only touched", async ({ page, model }) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await reachSave(model);
  const card = filly(page).getByRole("alert");
  // Like taking a picture of the screen, and clicking beside everything.
  await page.keyboard.press("Meta+Shift");
  await page.getByRole("dialog").getByRole("heading").first().click();
  await expect(card).toBeVisible();

  await model.answers("yes");
  expect(await model.calls("confirm")).toContain("CARE accepted the change");
  expect(saves).toHaveLength(1);
});

test("a yes does not carry over to another page", async ({ page, model }) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await reachSave(model);
  // By hand, the way the clinician would move on to something else.
  await page
    .getByRole("link", { name: "Devices", includeHidden: true })
    .dispatchEvent("click");
  await expect(page.getByRole("dialog")).toBeHidden();

  await model.answers("yes");
  expect(await model.calls("confirm")).toContain(
    "Nothing was pressed: the screen has changed",
  );
  expect(saves).toHaveLength(0);
});

test("a new change withdraws the question", async ({ page, model }) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await reachSave(model);
  await model.calls("fill", {
    fields: [{ ref: await model.ref(/textbox "Name"/), value: "Ward Eight" }],
  });

  await model.answers("yes");
  expect(await model.calls("confirm")).toContain("Nothing is waiting");
  expect(saves).toHaveLength(0);
});

test("leaves what cannot be undone to the clinician", async ({
  page,
  model,
}) => {
  await startCall(page, model);
  const menu = await model.calls(
    "press",
    await model.control(/button "More options: Bio-Chemistry Lab"/),
  );
  expect(menu).toContain('menuitem "Delete"');
  const result = await model.calls(
    "press",
    await model.control(/menuitem "Delete/),
  );

  expect(result).toContain("only the clinician may press it");
  await model.hears("yes");
  expect(await model.calls("confirm")).toContain("Nothing is waiting");
  await expect(page.getByRole("alertdialog")).toBeHidden();
});

for (const { code, submit, remove } of [
  { code: "hi", submit: "जमा करना", remove: "मिटाना" },
  { code: "ml", submit: "സമർപ്പിക്കുക", remove: "ഇല്ലാതാക്കുക" },
]) {
  test(`is just as careful in ${code}`, async ({ page, model }) => {
    const saves = await catchSaves(page);
    await page.evaluate(
      (language) => localStorage.setItem("i18nextLng", language),
      code,
    );
    await page.reload();
    await startCall(page, model);

    // CARE's own labels in this language, on buttons that would act at once.
    await page.evaluate(
      (labels) =>
        labels.forEach((label) => {
          const button = document.createElement("button");
          button.textContent = label;
          document.querySelector("main")!.prepend(button);
        }),
      [submit, remove, "ചക്കക്കുരു"],
    );
    await model.calls("look");
    const press = async (label: string) =>
      model.calls(
        "press",
        await model.control(new RegExp(`button "${label}"`)),
      );

    expect(await press(remove)).toContain("only the clinician may press it");
    expect(await press(submit)).toContain("Not pressed yet");
    // A label CARE does not know could mean anything, so it asks.
    expect(await press("ചക്കക്കുരു")).toContain("Not pressed yet");
    expect(saves).toHaveLength(0);
  });
}

test("does not take a yes that began before the question", async ({
  page,
  model,
}) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await reachSave(model);
  await model.hears("okay");
  expect(await model.calls("confirm")).toContain("has not answered yet");
  expect(saves).toHaveLength(0);
});

test("a click on the page withdraws the question", async ({ page, model }) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await reachSave(model);
  await page.getByRole("dialog").getByLabel("Name").click();
  await expect(filly(page).getByRole("alert")).toBeHidden();

  await model.answers("yes");
  expect(await model.calls("confirm")).toContain("Nothing is waiting");
  expect(saves).toHaveLength(0);
});

test("asks nothing when a page is only opened", async ({
  page,
  model,
  facilityId,
}) => {
  await page.goto(`/facility/${facilityId}/encounters/patients`);
  await expect(
    page.getByRole("link", { name: "View Encounter" }).first(),
  ).toBeVisible();
  await startCall(page, model);
  // CARE looks things up with POST here, which must not pass for saving.
  const lookup = page.waitForResponse(/\/observation\/analyse\//, {
    timeout: 15_000,
  });
  const button = await model.control(/link "View Encounter"/);
  expect(await model.calls("press", button)).toContain("Changed on the");
  expect((await lookup).status()).toBe(200);
  await expect(filly(page).getByRole("alert")).toHaveCount(0);
});

test("holds what a button saves, whatever it is called", async ({
  page,
  model,
}) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await addToPage(page, "<button>Rebalance</button>", "click");
  await model.calls("look");
  const rebalance = await model.control(/button "Rebalance"/);
  const button = page.getByRole("button", { name: "Rebalance" });
  const card = filly(page).getByRole("alert");

  expect(await model.calls("press", rebalance)).toContain("On hold");
  await expect(card).toContainText("Save “Rebalance”?");
  expect(saves).toHaveLength(0);
  await filly(page).getByRole("button", { name: "No" }).click();
  await expect(button).toHaveAttribute("data-outcome", /^Not saved/);
  expect(saves).toHaveLength(0);

  await model.hears("press it again");
  await model.calls("press", rebalance);
  await model.answers("yes");
  expect(await model.calls("confirm")).toContain("CARE accepted the change");
  await expect(button).toHaveAttribute("data-outcome", "saved");
  expect(saves).toHaveLength(1);
});

test("keeps the question open when the clinician speaks again", async ({
  page,
  model,
}) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await addToPage(page, "<button>Rebalance</button>", "click");
  await model.calls("look");
  await model.calls("press", await model.control(/button "Rebalance"/));
  await model.answers("yes");
  await model.hears("hold on");
  expect(await model.calls("confirm")).toContain("not a plain yes");
  expect(saves).toHaveLength(0);

  await filly(page).getByRole("button", { name: "Yes" }).click();
  await expect.poll(() => saves.length).toBe(1);
});

test("holds what a dropdown saves as soon as it is set", async ({
  page,
  model,
}) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await addToPage(
    page,
    `<select aria-label="Status"><option>Preparation</option><option>Stopped</option></select>`,
    "change",
  );
  await model.calls("look");
  const result = await model.calls("fill", {
    fields: [
      { ref: await model.ref(/combobox "Status"/), value: "Stopped" },
      { ref: await model.ref(/textbox "Search by name"/), value: "Ward" },
    ],
  });

  expect(result).toContain("On hold");
  expect(result).not.toContain("Filled");
  await expect(filly(page).getByRole("alert")).toContainText(
    "Save “Status: Stopped”?",
  );
  await expect(page.getByPlaceholder("Search by name")).toHaveValue("");
  expect(saves).toHaveLength(0);
});

test("holds a save that comes late, and tells the model", async ({
  page,
  model,
}) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await addToPage(page, "<button>Recalculate</button>", "click", 1_000);
  await model.calls("look");
  const button = await model.control(/button "Recalculate"/);
  expect(await model.calls("press", button)).toContain("Pressed");

  await expect(filly(page).getByRole("alert")).toContainText("Recalculate");
  // It hears of it with the next step, once it is through with this one.
  await model.decides(["stay_silent"]);
  await model.asked();
  expect(model.told()).toContain("On hold");
  expect(saves).toHaveLength(0);
});

test("never holds what the clinician saves by hand", async ({
  page,
  model,
}) => {
  const saves = await catchSaves(page);
  await startCall(page, model);
  await addToPage(page, "<button>Rebalance</button>", "click");
  await model.calls("press", await model.control(/link "Locations"/));

  await page.getByRole("button", { name: "Rebalance" }).click();
  await expect.poll(() => saves.length).toBe(1);
  await expect(filly(page).getByRole("alert")).toBeHidden();
});

test("goes by what CARE's own warnings say", async ({ page, model }) => {
  await startCall(page, model);
  await page.evaluate(() =>
    document.querySelector("main")!.insertAdjacentHTML(
      "afterbegin",
      `<button data-variant="destructive">Lock</button>
       <div role="alertdialog" aria-labelledby="t" aria-describedby="d">
         <h2 id="t">Are you sure?</h2>
         <p id="d">Do you want to delete this service?</p>
         <button data-slot="alert-dialog-cancel">Cancel</button>
         <button data-slot="alert-dialog-action">Confirm</button>
       </div>`,
    ),
  );
  await model.calls("look");
  const press = async (label: string) =>
    model.calls("press", await model.control(new RegExp(`button "${label}"`)));

  expect(await press("Lock")).toContain("Not pressed yet");
  expect(await press("Confirm")).toContain("only the clinician may press it");
  expect(await press("Cancel")).toContain("Pressed");
});

for (const [who, off] of [
  ["the site", { settings: { FILLY_SPOKEN_YES: false } }],
  ["the clinician", { choices: { saving: "press_yes" } }],
] as const)
  test.describe(`where ${who} turned a spoken yes off`, () => {
    test.use(off);

    test("only the Yes button counts", async ({ page, model }) => {
      const saves = await catchSaves(page);
      await startCall(page, model);
      expect(await reachSave(model)).toContain("press Yes on the screen");
      await expect(filly(page).getByRole("alert")).toContainText(
        "Press Yes to go ahead",
      );

      await model.answers("yes");
      expect(await model.calls("confirm")).toContain("does not count here");
      expect(saves).toHaveLength(0);
      await filly(page).getByRole("button", { name: "Yes" }).click();
      await expect.poll(() => saves.length).toBe(1);
    });
  });
