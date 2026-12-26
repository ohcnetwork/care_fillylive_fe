import { drawn, expect, filly, openForm, startCall, test } from "./care";
import type { Model } from "./model";

const GUIDE = "A clinical form is open.";

/** The reference of a question, from what the model was told about the form. */
function question(form: string, text: string) {
  const line = form
    .split("\n")
    .find((one) => /^q\d+ /.test(one) && one.includes(`"${text}"`));
  expect(line, `the form has ${text}`).toBeDefined();
  return line!.split(" ")[0];
}

const answers = (form: string, values: Record<string, unknown[]>) =>
  Object.entries(values).map(([text, value]) => ({
    id: question(form, text),
    values: value,
  }));

async function readForm(model: Model) {
  const form = await model.calls("read_form");
  expect(form).toContain("form: Nurse's Homecare Form");
  return form;
}

test.beforeEach(async ({ page, read, facilityId }) => {
  await openForm(page, read, facilityId, "nurses-homecare-form");
  await startCall(page);
});

test("fills several answers at once and undoes them", async ({
  page,
  model,
}) => {
  const form = await readForm(model);
  const result = await model.calls("fill_form", {
    answers: answers(form, {
      Pulse: [84],
      SpO2: [97],
      // CARE stores its own spelling of a choice; undo has to know that.
      Pain: ["mild"],
      "Nursing Care": ["BED_BATH", "CATHETER_CARE"],
    }),
  });

  expect(result).toContain("Answers taken.");
  expect(result).toMatch(/"Pulse" .*= 84/);
  expect(result).toMatch(/"Pain" .*= "MILD"/);
  expect(result).toContain("Nothing is saved until the form is submitted.");
  await expect(page.getByLabel("Pulse")).toHaveValue("84");
  await expect(page.getByRole("radio", { name: "MILD" })).toBeChecked();

  expect(await model.calls("undo")).toBe("Undone.");
  await expect(page.getByLabel("Pulse")).toHaveValue("");
  await expect(page.getByRole("radio", { name: "MILD" })).not.toBeChecked();
});

test("knows how to fill the form without reading it first", async ({
  page,
  model,
}) => {
  await expect.poll(() => model.told()).toContain(GUIDE);
  const guide = await model.told();
  expect(guide).toContain("- decimal: a number in the unit shown");
  expect(guide).toMatch(/"Pulse" \(decimal, \{Beats\}\/min\) = empty/);
  expect(guide).toContain("- medication_request: a new prescription");
  // What is optional is told apart from what an entry needs.
  expect(guide).toContain("Leave the others empty without a word");
  expect(guide).toMatch(/- appointment: a day, .* If said: a time, and the/);

  // The doctor's name is only asked for after a teleconsultation.
  const teleconsultation = question(guide, "Was a Teleconsultation Done?");
  expect(guide).toContain(
    `"Name of Doctor" (text) hidden until ${teleconsultation} equals "YES"`,
  );
  await expect(page.getByLabel("Name of Doctor")).toBeHidden();
  const result = await model.calls("fill_form", {
    answers: answers(guide, {
      Pulse: [84],
      "Was a Teleconsultation Done?": ["YES"],
      "Name of Doctor": ["Dr. Test"],
    }),
  });
  expect(result).toContain("Answers taken.");
  // Told once is enough.
  expect(result).not.toContain(GUIDE);
  await expect(page.getByLabel("Pulse")).toHaveValue("84");
  await expect(page.getByLabel("Name of Doctor")).toHaveValue("Dr. Test");
});

test("learns about a form that opens during a call", async ({
  page,
  model,
  facilityId,
}) => {
  const goTo = (href: string) =>
    page.evaluate((to) => {
      const { __TSR_ROUTER__: router } = window as unknown as {
        __TSR_ROUTER__: { navigate(to: { href: string }): Promise<void> };
      };
      return router.navigate({ href: to });
    }, href);
  const guides = async () => (await model.told()).split(GUIDE).length - 1;
  const form = new URL(page.url()).pathname;
  await expect.poll(guides).toBe(1);

  // Opened by Filly, it is part of what Filly is told about doing that.
  await goTo(`/facility/${facilityId}/settings/locations`);
  await expect(page.getByText("Ward A").first()).toBeVisible();
  expect(await model.calls("go_back")).toContain(GUIDE);

  // Opened by the clinician.
  await goTo(`/facility/${facilityId}/settings/locations`);
  await expect(page.getByText("Ward A").first()).toBeVisible();
  await goTo(form);
  await expect.poll(guides).toBe(2);
});

test("adds several entries to a list at once", async ({ page, model }) => {
  const form = await readForm(model);
  const result = await model.calls("fill_form", {
    answers: [
      { id: question(form, "Symptoms"), values: ["Fever"] },
      {
        id: question(form, "Symptoms"),
        // CARE shows this one with a synonym.
        values: ["Breathlessness"],
        since: "2026-01-15",
      },
      ...answers(form, { Pulse: [84] }),
    ],
  });
  expect(result).toMatch(/"Pulse" .*= 84/);
  expect(result).toContain('Check that "Fever" is in the list now.');
  expect(result).toContain('Check that "Breathlessness" is in the list now.');
  const onsets = page.getByRole("button", { name: /^Onset/ });
  await expect(onsets).toHaveCount(2);
  await expect(onsets.filter({ hasText: "Jan 15, 2026" })).toHaveCount(1);
  expect(await readForm(model)).toContain('"Symptoms" (symptom) = 2 entries');
});

test("says how, when a step is mixed up with another", async ({
  page,
  model,
}) => {
  const form = await readForm(model);
  const result = await model.calls("fill", {
    answers: answers(form, { Pulse: [84] }),
  });
  expect(result).toContain("Nothing was done: fill needs fields.");
  expect(result).toContain("use fill_form instead");
  await expect(page.getByLabel("Pulse")).toHaveValue("");
});

test("adds a symptom with the day it began", async ({ page, model }) => {
  const form = await readForm(model);
  const added = await model.calls("fill_form", {
    answers: answers(form, { Symptoms: ["Fever"] }),
  });
  expect(added).toContain('Check that "Fever" is in the list now.');
  // CARE starts every entry with today, which has to be seen to be put right.
  expect(added).toMatch(/button "Onset" = "\w+ \d+, \d{4}"/);

  const day = (offset: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return {
      typed: date.toLocaleDateString("sv"),
      shown: date.toLocaleDateString("en-US", { dateStyle: "medium" }),
    };
  };
  const onset = page.getByRole("button", { name: /^Onset/ });
  await model.calls("press", await model.control(/button "Onset"/));
  const box = await model.ref(/textbox .*\(YYYY-MM-DD/);
  const type = (value: string) =>
    model.calls("fill", { fields: [{ ref: box, value }] });

  const refused = await type(day(3).typed);
  expect(refused).toContain("CARE did not take");
  expect(refused).toContain("can't be in the future");
  const taken = await type(day(-3).typed);
  expect(taken).toContain("Filled, and read back.");
  expect(taken).toContain(`button "Onset" = "${day(-3).shown}"`);
  await expect(onset).toContainText(day(-3).shown);

  // The button itself takes a date too.
  const button = await model.ref(/button "Onset"/);
  expect(
    await model.calls("fill", {
      fields: [{ ref: button, value: day(-5).typed }],
    }),
  ).toContain("Filled, and read back.");
  await expect(onset).toContainText(day(-5).shown);
});

test("tells two medicines in one list apart", async ({ page, model }) => {
  const form = await readForm(model);
  await model.calls("fill_form", {
    answers: answers(form, { "Was a Teleconsultation Done?": ["YES"] }),
  });
  const add = async (value: string) =>
    expect(
      await model.calls("fill_form", {
        answers: answers(form, { "Advice Medicine": [value] }),
      }),
    ).toContain(`Check that "${value}" is in the list now.`);
  await add("Paracetamol 500 mg tablet");
  await add("Amoxicillin 500 mg capsule");
  // CARE hides the page while a list is open. Back again, it is not news.
  const [reported] = (await model.sent()).slice(-1);
  expect(JSON.stringify(reported)).not.toContain("Systolic Blood Pressure");

  const often = await model.control(/combobox "Frequency" in "Amoxicillin/);
  await model.calls("press", often);
  await model.calls(
    "press",
    await model.control(/option "1-1-1 \(Thrice a day\)"/),
  );
  // Where CARE keeps the boxes of one medicine.
  const row = (medicine: string) =>
    page.locator("div.grid").filter({ hasText: medicine }).last();
  await expect(row("Amoxicillin")).toContainText("Thrice a day");
  await expect(row("Paracetamol")).not.toContainText("Thrice a day");

  // CARE forgets a duration that is only typed, once the box loses the focus.
  const duration = row("Amoxicillin").getByLabel("Duration");
  const long = await model.ref(/textbox "Duration" in "Amoxicillin/);
  for (const value of ["5 days", "45 days"]) {
    const result = await model.calls("fill", {
      fields: [{ ref: long, value }],
    });
    expect(result).toContain("Filled, and read back.");
    await page.getByLabel("Name of Doctor").focus();
    await expect(duration).toHaveValue(value);
  }
  const result = await model.calls("fill", {
    fields: [{ ref: long, value: "a while" }],
  });
  expect(result).toContain('No single option is called "a while"');
  await expect(duration).toHaveValue("45 days");
});

test("adds a note without touching the answer", async ({ page, model }) => {
  const form = await readForm(model);
  await model.calls("fill_form", { answers: answers(form, { Pulse: [84] }) });
  const [pulse] = answers(form, { Pulse: [] });
  const result = await model.calls("fill_form", {
    answers: [{ ...pulse, note: "after a walk" }],
  });
  expect(result).toContain("Answers taken.");
  await expect(page.getByLabel("Pulse")).toHaveValue("84");

  await model.calls("fill_form", { answers: [pulse] });
  await expect(page.getByLabel("Pulse")).toHaveValue("");
});

test("passes on what CARE does not accept", async ({ page, model }) => {
  const form = await readForm(model);
  const result = await model.calls("fill_form", {
    answers: answers(form, { Pulse: ["about eighty"], SpO2: [97] }),
  });

  expect(result).toContain("Not all answers were taken");
  expect(result).toContain('"about eighty" is not a number');
  expect(result).toMatch(/"SpO2" .*= 97/);
  await expect(page.locator(":focus-visible")).toHaveAccessibleName(/SpO2/);
});

test("fills the same form by its controls too", async ({ page, model }) => {
  const sleep = {
    ref: await model.ref(/radio "SATISFACTORY" in "Sleep"/),
    value: "on",
  };
  const duration = {
    ref: await model.ref(/combobox "Visit Duration"/),
    value: "LESS_THAN_1_HOUR",
  };
  const picker = page.getByRole("combobox", { name: /Visit Duration/ });
  // CARE's own focus style shows where Filly is, without a box on top of it.
  const focused = page.locator(":focus-visible");
  const ring = drawn(page, "ring");

  expect(await model.calls("fill", { fields: [sleep, duration] })).toContain(
    "Filled, and read back.",
  );
  await expect(picker).toContainText("LESS_THAN_1_HOUR");
  await expect(picker.and(focused)).toBeVisible();
  await expect(ring).toHaveAttribute("d", "");

  await model.calls("fill", { fields: [{ ...sleep, value: "on" }] });
  await expect(focused).toHaveRole("radio");
  await expect(ring).toHaveAttribute("d", "");
});

test("does not guess what a choice should be", async ({ page, model }) => {
  const result = await model.calls("fill", {
    fields: [{ ref: await model.ref(/radio "MILD"/), value: "true" }],
  });
  expect(result).toContain("takes only on or off");
  await expect(page.getByRole("radio", { name: "MILD" })).not.toBeChecked();
});

test("keeps an answer when it only gets a note", async ({ page, model }) => {
  const form = await readForm(model);
  await model.calls("fill_form", { answers: answers(form, { Pulse: [84] }) });
  const result = await model.calls("fill_form", {
    answers: [
      { id: question(form, "Pulse"), values: [""], note: "After a walk" },
    ],
  });
  expect(result).toContain('Noted at "Pulse".');
  await expect(page.getByLabel("Pulse")).toHaveValue("84");
});

test.describe("booking the next visit", () => {
  const now = new Date();
  /** A month ahead, so the day is never in the past. */
  const day = new Date(now.getFullYear(), now.getMonth() + 1, 15);
  const month = day.toLocaleDateString("en", {
    month: "long",
    year: "numeric",
  });
  const weekday = day.toLocaleDateString("en", { weekday: "short" });

  test.beforeEach(async ({ page }) => {
    await page.route("**/slots/availability_stats/", (route) => {
      const { from_date } = route.request().postDataJSON();
      const free = { total_slots: 4, booked_slots: 0 };
      return route.fulfill({
        json: { [`${from_date.slice(0, 8)}15`]: free },
      });
    });
    await page.route("**/slots/get_slots_for_day/", (route) => {
      const { day } = route.request().postDataJSON();
      const slot = (id: string, from: string, to: string) => ({
        id,
        availability: {
          name: "Morning",
          tokens_per_slot: 2,
          schedule: { id: "s1", name: "Week" },
        },
        start_datetime: `${day}T${from}:00`,
        end_datetime: `${day}T${to}:00`,
        allocated: 0,
      });
      const results = [
        slot("t1", "09:00", "09:30"),
        slot("t2", "09:30", "10:00"),
      ];
      return route.fulfill({ json: { results } });
    });
  });

  test("needs nothing but a day", async ({ page, model }) => {
    const form = await readForm(model);
    const visit = question(form, "Next Visit On");
    expect(form).toMatch(
      /"Next Visit On" \(appointment\) .*with press and fill: .*"Select appointment slot"/,
    );
    const refused = await model.calls("fill_form", {
      answers: [{ id: visit, values: ["next week"] }],
    });
    expect(refused).toContain(`Nothing was put in ${visit}`);

    const press = async (control: RegExp) =>
      model.calls("press", await model.control(control));
    await press(/button "Select appointment slot"/);
    const shown = await press(/button "Next Month"/);
    // A bare number could be any day of the week.
    expect(shown).toMatch(new RegExp(`"15 .*" in "${weekday} ${month}"`, "i"));
    expect(shown).toMatch(/"16 .*" in ".*" \(disabled\)/);

    // The wrong day by a slip in the reference, and one without a free slot.
    const { ref } = await model.control(/button "15 /);
    const slip = await model.calls("press", { ref, name: "16 4 left" });
    expect(slip).toMatch(
      /^Nothing was pressed: e\d+ is "15 .*, not "16 4 left"/,
    );
    expect(await press(/button "16 /)).toContain("switched off for now");

    const slots = await press(/button "15 /);
    expect(slots).toMatch(/button "09:00 .*" \(selected\)/);
    // This only puts the slot in the form, so there is nothing to ask.
    expect(await press(/button "Submit"/)).toContain('Pressed "Submit".');
    await expect(filly(page).getByRole("alert")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /between 9:00 AM/ }),
    ).toBeVisible();
  });
});

test("asks before the form is saved", async ({ page, model }) => {
  let saved = false;
  await page.route("**/api/v1/**", (route) => {
    if (route.request().method() === "GET") return route.fallback();
    saved = true;
    return route.fulfill({ json: { results: [] } });
  });
  const form = await readForm(model);
  await model.calls("fill_form", { answers: answers(form, { Pulse: [84] }) });
  const result = await model.calls(
    "press",
    await model.control(/button "Save Changes"/),
  );

  expect(result).toContain("Not pressed yet");
  await expect(filly(page).getByRole("alert")).toContainText("Save Changes");
  await page.waitForTimeout(300);
  expect(saved).toBe(false);

  await model.answers("yes, save it");
  await model.calls("confirm");
  expect(saved).toBe(true);
});
