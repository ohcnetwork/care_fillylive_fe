import type { Page } from "@playwright/test";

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

test.beforeEach(async ({ page, model, read, facilityId }) => {
  await openForm(page, read, facilityId, "nurses-homecare-form");
  await startCall(page, model);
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
  // In words that can be understood without the form.
  expect(await model.summary()).toBe(
    "Answers taken: Pulse: 84; SpO2: 97; Pain: mild; Nursing Care: BED_BATH, CATHETER_CARE.",
  );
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
  const guide = model.told();
  expect(guide).toContain(GUIDE);
  expect(guide).toContain("- decimal: a number in the unit shown");
  expect(guide).toMatch(/"Pulse" \(decimal, \{Beats\}\/min\) = empty/);
  expect(guide).toContain("- medication_request: only the name of a medicine");
  // What is optional is told apart from what an entry needs.
  expect(guide).toContain("Leave the others empty without a word");
  expect(guide).toMatch(/- appointment: a day, .* If said: the time as/);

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
  const guides = () => model.told().split(GUIDE).length - 1;
  const form = new URL(page.url()).pathname;
  expect(guides()).toBe(1);

  // Opened by Filly, it is part of what Filly is told about doing that.
  await goTo(`/facility/${facilityId}/settings/locations`);
  await expect(page.getByText("Ward A").first()).toBeVisible();
  expect(await model.calls("go_back")).toContain(GUIDE);

  // Opened by the clinician.
  await goTo(`/facility/${facilityId}/settings/locations`);
  await expect(page.getByText("Ward A").first()).toBeVisible();
  await goTo(form);
  await expect(page.getByLabel("Pulse")).toBeVisible();
  await model.hears("The pulse is 84.");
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
  expect(result).toContain('"Fever" is in the list now.');
  expect(result).toContain('"Breathlessness" is in the list now.');
  expect(await model.summary()).toBe(
    "Answers taken: Symptoms: Fever; Symptoms: Breathlessness, since 2026-01-15; Pulse: 84.",
  );
  const onsets = page.getByRole("button", { name: /^Onset/ });
  await expect(onsets).toHaveCount(2);
  await expect(onsets.filter({ hasText: "Jan 15, 2026" })).toHaveCount(1);
  expect(await readForm(model)).toContain('"Symptoms" (symptom) = 2 entries');
});

test("does not claim an entry that could not be added", async ({ model }) => {
  const form = await readForm(model);
  const result = await model.calls("fill_form", {
    answers: answers(form, { Symptoms: ["Zzqqxx"], Pulse: [84] }),
  });
  expect(result).toMatch(
    /^Not all answers were taken:\nq\d+: Not all of it was filled in/,
  );
  expect(result).toContain('Nothing in the list matches "Zzqqxx".');
  expect(result).not.toContain("goes in its own row");
  expect(await model.summary()).toBe(
    "Not all answers were taken: Symptoms: Zzqqxx (not taken as given); Pulse: 84.",
  );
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
  const [fever] = answers(form, { Symptoms: ["Fever"] });
  const added = await model.calls("fill_form", {
    answers: [{ ...fever, note: "Mostly at night" }],
  });
  // Which goes in the row, so it is not in the form yet.
  expect(added).toMatch(/^Not all answers were taken:/);
  expect(added).toContain("The note was not taken.");
  expect(await model.summary()).toBe(
    "Not all answers were taken: Symptoms: Fever, Mostly at night (not taken as given).",
  );
  expect(added).toContain('"Fever" is in the list now.');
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
    ).toContain(`"${value}" is in the list now.`);
  await add("Paracetamol 500 mg tablet");
  await add("Amoxicillin 500 mg capsule");
  // CARE hides the page while a list is open. Back again, it is not news.
  expect(await model.last()).not.toContain("Systolic Blood Pressure");

  const often = await model.control(/combobox "Frequency" in "Amoxicillin/);
  await model.calls("press", often);
  expect(await model.summary()).toMatch(/^Pressed: Frequency in Amoxicillin/);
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

test("adds a medicine by its name alone, and never twice", async ({
  page,
  model,
}) => {
  const form = await readForm(model);
  await model.calls("fill_form", {
    answers: answers(form, { "Was a Teleconsultation Done?": ["YES"] }),
  });
  const add = async (value: string) =>
    model.calls("fill_form", {
      answers: answers(form, { "Advice Medicine": [value] }),
    });
  const rows = page.getByText("Paracetamol 500 mg tablet", { exact: true });

  // What else it needs is for CARE to say when the form is saved.
  const added = await add("Paracetamol");
  expect(added).toMatch(/^Answers taken\./);
  expect(added).toContain(
    '"Paracetamol 500 mg tablet" is in the list now, as the only one that fits "Paracetamol"',
  );
  expect(await model.summary()).toBe(
    "Answers taken: Advice Medicine: Paracetamol (added as Paracetamol 500 mg tablet).",
  );
  await expect(rows).toHaveCount(1);

  // Also not when it is picked in the list itself.
  await model.calls("press", await model.control(/combobox "Add another/));
  const search = await model.ref(/combobox "Search products"/);
  await model.calls("fill", {
    fields: [{ ref: search, value: "Paracetamol" }],
  });
  const option = await model.control(/option "Paracetamol 500 mg tablet"/);
  expect(await model.calls("press", option)).toContain(
    "is in the list already",
  );
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(1);

  for (const again of ["Paracetamol 500 mg", "paracetamol 500mg tablet"]) {
    const result = await add(again);
    expect(result).toMatch(/^Not all answers were taken:/);
    expect(result).toContain("is in the list already");
  }
  await expect(rows).toHaveCount(1);
});

test("fills in more of an entry that is in the list already", async ({
  page,
  model,
}) => {
  const form = await readForm(model);
  await model.calls("fill_form", {
    answers: answers(form, { "Was a Teleconsultation Done?": ["YES"] }),
  });
  const id = question(form, "Advice Medicine");
  const fill = (values: string[], rest: Record<string, string> = {}) =>
    model.calls("fill_form", {
      answers: [
        {
          id,
          values,
          rest: Object.entries(rest).map(([field, value]) => ({
            field,
            value,
          })),
        },
      ],
    });
  const row = (medicine: string) =>
    page.locator("div.grid").filter({ hasText: medicine }).last();
  const tablet = "Paracetamol 650 mg oral tablet";

  await fill(["Paracetamol 650 mg"]);
  expect(await readForm(model)).toContain(`= 1 entries: "${tablet}"`);

  // The only one there is, so it needs no name.
  const often = { Frequency: "1-1-1 (Thrice a day)", Duration: "5 days" };
  const result = await fill([], { Dosage: "1 tablet", ...often });
  expect(result).toMatch(/^Answers taken\./);
  expect(result).toContain(`in the row of "${tablet}": Filled, and read back.`);
  await expect(row(tablet)).toContainText("Thrice a day");
  await expect(row(tablet).getByLabel("Duration")).toHaveValue("5 days");

  // With two, each keeps its own.
  expect(await fill(["Amoxicillin 500 mg"])).toMatch(/^Answers taken\./);
  expect(await fill([], { Duration: "3 days" })).toContain(
    `which is one of ${tablet}; Amoxicillin 500 mg capsule`,
  );
  // As they say it, and as CARE writes it.
  await fill(["Paracetamol 650 mg"], { Duration: "7 days" });
  await fill(["Amoxicillin 500 mg capsule"], { Duration: "3 days" });
  await expect(row(tablet).getByLabel("Duration")).toHaveValue("7 days");
  await expect(row("Amoxicillin").getByLabel("Duration")).toHaveValue("3 days");

  // It could be this one or another one, and a dose is never a guess.
  expect(await fill(["Paracetamol"], { Dosage: "2 tablets" })).toContain(
    `Nothing was done with "Paracetamol", because "${tablet}" is in the list.`,
  );
  expect(await readForm(model)).toContain("= 2 entries");

  expect(await model.calls("undo")).toContain(
    'In the row of "Amoxicillin 500 mg capsule": Undone.',
  );
  await expect(row("Amoxicillin").getByLabel("Duration")).not.toHaveValue(
    "3 days",
  );
  await expect(row(tablet).getByLabel("Duration")).toHaveValue("7 days");

  // The same for a symptom.
  const symptom = answers(form, { Symptoms: ["Fever"] })[0];
  await model.calls("fill_form", { answers: [symptom] });
  const worse = await model.calls("fill_form", {
    answers: [{ ...symptom, rest: [{ field: "Severity", value: "Severe" }] }],
  });
  expect(worse).toMatch(/^Answers taken\./);
  expect(worse).toMatch(/combobox "Severity".* = "Severe"/);
  expect(await readForm(model)).toContain('(symptom) = 1 entries: "Fever"');
});

test("fills in the whole row of a new entry at once", async ({
  page,
  model,
}) => {
  const form = await readForm(model);
  expect(
    await model.calls("fill_form", {
      answers: answers(form, {
        "Advice Medicine": ["Paracetamol 500 mg", "Ibuprofen"],
      }),
    }),
  ).toMatch(
    /Not added: "Paracetamol 500 mg", "Ibuprofen", because the question is hidden until q\d+ equals/,
  );
  await model.calls("fill_form", {
    answers: answers(form, { "Was a Teleconsultation Done?": ["YES"] }),
  });
  const [medicine] = answers(form, {
    "Advice Medicine": ["Paracetamol 500 mg"],
  });
  const [symptom] = answers(form, { Symptoms: ["Fever"] });
  const result = await model.calls("fill_form", {
    answers: [
      {
        ...medicine,
        // How often comes first on the screen, and sets how long again.
        rest: [
          { field: "Duration", value: "6 days" },
          { field: "Frequency", value: "1-1-1 (Thrice a day)" },
          { field: "Dosage", value: "2 tablets" },
        ],
      },
      {
        ...symptom,
        since: "2026-01-15",
        rest: [
          { field: "Severity", value: "Severe" },
          { field: "Colour", value: "Red" },
        ],
      },
    ],
  });
  const summary = await model.summary();
  const row = page
    .locator("div.grid")
    .filter({ hasText: "Paracetamol" })
    .last();
  await expect(row).toContainText("Thrice a day");
  await expect(row.getByLabel("Duration")).toHaveValue("6 days");
  expect(result).toMatch(/combobox "Dosage".* = "2 tablets"/);
  // The unit only changes when they said another one.
  const dose = await model.ref(/combobox "Dosage"/);
  for (const [value, shown] of [
    ["3 tablet", "3 tablets"],
    ["4", "4 tablets"],
    ["500 milligram", "500 milligram"],
    ["1.5", "1.5 milligram"],
    ["2 tabs", "2 tablets"],
    ["5 ml", "5 milliliter"],
  ])
    expect(
      await model.calls("fill", { fields: [{ ref: dose, value }] }),
    ).toMatch(new RegExp(`combobox "Dosage".* = "${shown}"`));
  // What CARE has no way to write is not turned into another dose.
  for (const value of ["1/2 tablet", "1-2 tablets", "2 puffs"]) {
    const refused = await model.calls("fill", {
      fields: [{ ref: dose, value }],
    });
    expect(refused).toContain("left as it is");
    await expect(row.locator("input[inputmode=decimal]")).toHaveValue("5");
    await expect(row).toContainText("milliliter");
    await expect(page.getByRole("option")).toHaveCount(0);
  }
  expect(result).toMatch(/combobox "Severity".* = "Severe"/);
  expect(result).toMatch(/button "Onset".* = "Jan 15, 2026"/);
  // Nothing is left out without a word.
  expect(result).toContain("its row has no such field: Colour Red.");
  expect(summary).toBe(
    "Not all answers were taken: Advice Medicine: Paracetamol 500 mg, Duration 6 days, Frequency 1-1-1 (Thrice a day), Dosage 2 tablets (added as Paracetamol 500 mg tablet); Symptoms: Fever, since 2026-01-15, Severity Severe, Colour Red (not taken as given).",
  );
});

test("takes a medicine from the full list when it is no product", async ({
  page,
  model,
}) => {
  const form = await readForm(model);
  await model.calls("fill_form", {
    answers: answers(form, { "Was a Teleconsultation Done?": ["YES"] }),
  });
  const id = question(form, "Advice Medicine");
  const add = (name: string, dose: string) =>
    model.calls("fill_form", {
      answers: [
        { id, values: [name], rest: [{ field: "Dosage", value: dose }] },
      ],
    });

  const added = await add("Paracetamol 650 mg", "1 tablet");
  expect(added).toMatch(/^Answers taken\./);
  expect(added).toContain('"Paracetamol 650 mg oral tablet" is in the list');
  expect(added).toMatch(/combobox "Dosage".* = "1 tablets"/);

  // Several there have it in their name, so none of them is a guess.
  const unsure = await add("Ibuprofen 200 mg", "1 tablet");
  expect(unsure).toMatch(
    /^Not all answers were taken:[^]*Ibuprofen 200 mg oral tablet; [^]*Nothing was added/,
  );
  await expect(page.getByRole("option")).toHaveCount(0);

  // No product, and the full list has every strength there is.
  expect(await add("Naproxen", "1 tablet")).toMatch(
    /The list has: [^]*Naproxen 200 mg oral capsule[^]*Nothing was added/,
  );

  // The row starts with this very dose.
  const product = await add("Ibuprofen", "1 tablet");
  expect(product).toMatch(/^Answers taken\./);
  expect(product).toContain('"Ibuprofen 400 mg tablet" is in the list now');
  expect(product).toMatch(/combobox "Dosage".* = "1 tablets"/);

  const exact = await add("Ibuprofen 200 mg oral tablet", "2 tablets");
  expect(exact).toMatch(/^Answers taken\./);
  expect(exact).toMatch(/combobox "Dosage".* = "2 tablets"/);
  // In its own row, and not once more.
  expect(await add("Paracetamol 650 mg", "2 tablets")).toContain(
    'in the row of "Paracetamol 650 mg oral tablet": Filled',
  );
  expect(await readForm(model)).toContain(
    '"Advice Medicine" (medication_request) = 3 entries',
  );
});

test("asks which form of a medicine when there are two", async ({
  page,
  model,
}) => {
  await page.route(
    "**/product_knowledge/?*alternate_names=*",
    async (route) => {
      const response = await route.fetch();
      const found = await response.json();
      const [product] = found.results;
      if (product?.name === "Paracetamol 500 mg tablet")
        found.results.push({
          ...product,
          id: "0f0e0d0c-0b0a-4908-8706-050403020100",
          name: "Paracetamol 120 mg suppository",
        });
      await route.fulfill({ response, json: found });
    },
  );
  const form = await readForm(model);
  await model.calls("fill_form", {
    answers: answers(form, { "Was a Teleconsultation Done?": ["YES"] }),
  });
  const result = await model.calls("fill_form", {
    answers: answers(form, { "Advice Medicine": ["Paracetamol"] }),
  });
  expect(result).toMatch(
    /The list has: Paracetamol 500 mg tablet; Paracetamol 120 mg suppository[^]*Nothing was added/,
  );
});

test("leaves a list open for the clinician who takes over", async ({
  page,
  model,
}) => {
  const form = await readForm(model);
  await model.calls("fill_form", {
    answers: answers(form, { "Was a Teleconsultation Done?": ["YES"] }),
  });
  // The search never ends, so Filly is still at it.
  await page.route("**/product_knowledge/?*alternate_names=P*", () => {});
  await model.asks("fill_form", {
    answers: answers(form, { "Advice Medicine": ["Paracetamol 500 mg"] }),
  });
  const list = page.getByRole("dialog").filter({ has: page.getByRole("tab") });
  await expect(list.getByRole("combobox")).toHaveValue("Paracetamol 500 mg");
  await list.getByRole("tab", { name: "Medication" }).click();
  await list
    .getByRole("option", { name: "Paracetamol 500 mg oral tablet" })
    .click();
  await expect(list).toBeHidden();
  await expect(
    page.getByText("Paracetamol 500 mg oral tablet", { exact: true }),
  ).toBeVisible();
});

test("does not say that an entry is undone", async ({ page, model }) => {
  const form = await readForm(model);
  await model.calls("fill_form", { answers: answers(form, { Pulse: [80] }) });
  await model.calls("fill_form", {
    answers: answers(form, { Pulse: [84], Symptoms: ["Fever"] }),
  });
  const undone = await model.calls("undo");
  expect(undone).toMatch(/^Not all of it was undone\./);
  expect(undone).toContain('"Fever" is still in its list.');
  await expect(page.getByLabel("Pulse")).toHaveValue("80");

  // Added on the screen, it is not the pulse before it that is undone.
  const adder = await model.ref(/combobox "Add another Symptom/);
  await model.calls("fill", { fields: [{ ref: adder, value: "Cough" }] });
  expect(await model.calls("undo")).toContain('"Cough" is still in its list.');
  await expect(page.getByLabel("Pulse")).toHaveValue("80");
});

test("gives what goes in a row to one entry only", async ({ page, model }) => {
  const form = await readForm(model);
  const [both] = answers(form, { Symptoms: ["Fever", "Breathlessness"] });
  const result = await model.calls("fill_form", {
    answers: [{ ...both, since: "2026-01-15" }],
  });
  expect(result).toContain("Give each of them an answer of its own.");
  await expect(page.getByRole("button", { name: /^Onset/ })).toHaveCount(0);
});

test("mentions what the form has no place for", async ({ model }) => {
  const form = await readForm(model);
  const result = await model.calls("fill_form", {
    answers: answers(form, { Pulse: [84] }),
    no_place: ["shoe size 42"],
  });
  expect(result).toContain("this form has no place for shoe size 42.");
});

test("adds a note without touching the answer", async ({ page, model }) => {
  const form = await readForm(model);
  await model.calls("fill_form", { answers: answers(form, { Pulse: [0] }) });
  expect(await model.summary()).toBe("Answers taken: Pulse: 0.");
  const [pulse] = answers(form, { Pulse: [] });
  const result = await model.calls("fill_form", {
    answers: [{ ...pulse, note: "after a walk" }],
  });
  expect(result).toContain("Answers taken.");
  await expect(page.getByLabel("Pulse")).toHaveValue("0");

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
  expect(await model.summary()).toBe(
    "Not all answers were taken: Pulse: about eighty (not taken as given); SpO2: 97.",
  );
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
  /** The 15th of next month, so it is never in the past, and days around it. */
  const day = (date = 15) => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() + 1, date);
  };
  const iso = (date?: number) => day(date).toLocaleDateString("sv");
  const weekday = (style: "short" | "long", date?: number) =>
    day(date).toLocaleDateString("en", { weekday: style });
  const month = day().toLocaleDateString("en", {
    month: "long",
    year: "numeric",
  });

  const person = (id: string, prefix: string, first: string, last: string) => ({
    id,
    prefix,
    first_name: first,
    last_name: last,
    username: id,
  });

  /** Who was asked about, for each look at the free slots. */
  let asked: { resource_id: string; resource_type: string }[];

  test.beforeEach(async ({ page }) => {
    asked = [];
    await page.route("**/slots/availability_stats/", (route) => {
      const { from_date, to_date } = route.request().postDataJSON();
      const free = { total_slots: 4, booked_slots: 0 };
      const full = { total_slots: 4, booked_slots: 4 };
      const days = { [iso(14)]: full, [iso()]: free, [iso(16)]: free };
      const json = Object.fromEntries(
        Object.entries(days).filter(
          ([one]) => one >= from_date && one <= to_date,
        ),
      );
      return route.fulfill({ json });
    });
    await page.route("**/slots/get_slots_for_day/", (route) => {
      const { day, ...resource } = route.request().postDataJSON();
      asked.push(resource);
      const slot = (id: string, from: string, to: string, allocated = 0) => ({
        id,
        availability: {
          name: "Morning",
          tokens_per_slot: 2,
          schedule: { id: "s1", name: "Week" },
        },
        start_datetime: `${day}T${from}:00`,
        end_datetime: `${day}T${to}:00`,
        allocated,
      });
      const results = {
        [iso()]: [
          slot("t0", "08:30", "09:00", 2),
          slot("t1", "09:00", "09:30"),
          slot("t2", "09:30", "10:00"),
        ],
        [iso(16)]: [slot("t3", "14:00", "14:30")],
      }[day as string];
      return route.fulfill({ json: { results: results ?? [] } });
    });
    await page.route("**/appointments/available_users/**", (route) =>
      route.fulfill({
        json: {
          users: [
            person("u1", "Dr.", "Asha", "Nair"),
            person("u2", "Dr.", "Asha", "Menon"),
            person("u3", "", "Ravi", "Pillai"),
          ],
        },
      }),
    );
  });

  const slotShown = (page: Page) =>
    page.getByRole("button", { name: /between/ });

  test("needs nothing but a day", async ({ page, model }) => {
    const form = await readForm(model);
    const visit = question(form, "Next Visit On");
    expect(form).toMatch(/"Next Visit On" \(appointment\)[^\n]* = empty/);
    expect(model.told()).toMatch(/all at once:\n- appointment: a day, /);

    const booked = await model.calls("fill_form", {
      answers: [{ id: visit, values: [iso()], note: "Dressing" }],
    });
    // The first one is full.
    const slot = `${weekday("long")} ${iso()}, 09:00 to 09:30, with `;
    expect(booked).toContain("Answers taken.");
    expect(booked).toContain(`"Next Visit On" (appointment) = ${slot}`);
    expect(booked).not.toContain("tell them");
    expect(asked).toEqual([
      { resource_type: "practitioner", resource_id: expect.any(String) },
    ]);
    expect(await model.summary()).toContain(
      `Answers taken: Next Visit On: ${iso()}, Dressing (${slot}`,
    );
    await expect(slotShown(page)).toContainText("9:00 AM");
    await expect(filly(page).getByRole("alert")).toHaveCount(0);

    // Without a day it is about what is booked.
    const noted = await model.calls("fill_form", {
      answers: [{ id: visit, values: [], note: "Bring the reports" }],
    });
    expect(noted).toContain("Answers taken.");
    await expect(slotShown(page)).toContainText("9:00 AM");
    await expect(page.getByText("Bring the reports")).toBeVisible();
    expect(await model.calls("undo")).toBe("Undone.");
    await expect(page.getByText("Dressing")).toBeVisible();

    expect(await model.calls("undo")).toBe("Undone.");
    await expect(slotShown(page)).toBeHidden();
  });

  test("books with whoever is picked on the screen", async ({
    page,
    model,
  }) => {
    const form = await readForm(model);
    const id = question(form, "Next Visit On");
    await page.getByRole("combobox", { name: "Select practitioner" }).click();
    await page
      .getByPlaceholder(/search/i)
      .last()
      .fill("Pillai");
    await page.getByRole("option", { name: "Ravi Pillai" }).click();
    const booked = await model.calls("fill_form", {
      answers: [{ id, values: [iso()] }],
    });
    expect(booked).toContain("with Ravi Pillai");
  });

  test("finds the time and the person they ask for", async ({
    page,
    model,
  }) => {
    const form = await readForm(model);
    const id = question(form, "Next Visit On");
    const book = (values: string[], who?: string) =>
      model.calls("fill_form", { answers: [{ id, values, with: who }] });

    const period = `${iso(14)}/${iso(20)}`;
    expect(await book([period])).toContain(`${iso()}, 09:00 to 09:30`);
    expect(await book([iso(), "09:30"])).toContain("09:30 to 10:00");
    // The first day with something free has nothing in the afternoon.
    const later = await book([period, "afternoon"]);
    expect(later).toContain(`${iso(16)}, 14:00 to 14:30`);
    expect(later).not.toContain("tell them");
    const nearest = await book([iso(), "12:15"]);
    expect(nearest).toContain("09:30 to 10:00");
    expect(nearest).toContain("tell them which one it is");
    // The nearest of all days, not of the first one with something free.
    expect(await book([period, "13:45"])).toContain(`${iso(16)}, 14:00`);
    // Longer than CARE looks through at once.
    await book([iso()]);
    expect(await book([`${iso(1)}/${iso(60)}`, "14:00"])).toContain(
      `${iso(16)}, 14:00`,
    );

    expect(await book([iso()], "doctor Asha Menon")).toContain(
      "with Dr. Asha Menon",
    );
    expect(asked.at(-1)).toEqual({
      resource_type: "practitioner",
      resource_id: "u2",
    });
    // It stays with them until someone else is named.
    expect(await book([iso(16)])).toContain("with Dr. Asha Menon");
    await expect(slotShown(page)).toContainText("2:00 PM");
  });

  test("books nothing they did not ask for", async ({ page, model }) => {
    const form = await readForm(model);
    const id = question(form, "Next Visit On");
    const book = (values: string[], who?: string) =>
      model.calls("fill_form", { answers: [{ id, values, with: who }] });

    const full = await book([iso(14)]);
    expect(full).toContain(`no free slot on ${weekday("long", 14)}`);
    expect(full).toContain(`next day with one is ${weekday("long")} ${iso()}`);
    expect(await model.summary()).toBe(
      `Not all answers were taken: Next Visit On: ${iso(14)} (not taken as given).`,
    );
    expect(await book([iso()], "Dr Asha")).toContain(
      'Several are called "Dr Asha": Dr. Asha Nair, Dr. Asha Menon. Ask which',
    );
    expect(await book([iso()], "Dr House")).toContain(
      'Nobody and nothing called "Dr House" takes appointments here.',
    );
    expect(await book(["next week"])).toContain("a day as YYYY-MM-DD");
    expect(await book(["2024-01-01"])).toContain("has passed");
    for (const period of [`${iso(20)}/${iso(14)}`, `${iso(1)}/${iso(200)}`])
      expect(await book([period])).toContain("92 days at most");
    expect(await book([], "Dr. Asha Menon")).toContain("Give the day with it");
    await expect(slotShown(page)).toBeHidden();
  });

  test("knows which day a bare number on the calendar is", async ({
    page,
    model,
  }) => {
    const press = async (control: RegExp) =>
      model.calls("press", await model.control(control));
    await press(/button "Select appointment slot"/);
    const shown = await press(/button "Next Month"/);
    expect(shown).toMatch(
      new RegExp(`"15 .*" in "${weekday("short")} ${month}"`, "i"),
    );
    expect(shown).toMatch(/"17 .*" in ".*" \(disabled\)/);

    // The wrong day by a slip in the reference, and one without a free slot.
    const { ref } = await model.control(/button "15 /);
    const slip = await model.calls("press", { ref, name: "17 4 left" });
    expect(slip).toMatch(
      /^Nothing was pressed: e\d+ is "15 .*, not "17 4 left"/,
    );
    expect(await press(/button "17 /)).toContain("switched off for now");

    const slots = await press(/button "15 /);
    expect(slots).toMatch(/button "09:00 .*" \(selected\)/);
    // This only puts the slot in the form, so there is nothing to ask.
    expect(await press(/button "Submit"/)).toContain('Pressed "Submit".');
    await expect(filly(page).getByRole("alert")).toHaveCount(0);
    await expect(slotShown(page)).toBeVisible();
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

test.describe("a service request", () => {
  test("is added in one step, once, and opens for the rest", async ({
    page,
    model,
  }) => {
    await page.getByRole("button", { name: "Stop" }).click();
    await page.goto(
      new URL("service_request", page.url().replace(/[^/]*$/, "")).pathname,
    );
    await startCall(page, model);
    const id = /(q\d+) "Service Request"/.exec(model.told())![1];
    const add = (value: string) =>
      model.calls("fill_form", { answers: [{ id, values: [value] }] });

    const added = await add("CBC");
    expect(added).toMatch(/^Answers taken\./);
    expect(added).toContain(
      '"Complete Blood Count (CBC) Panel" is in the list now',
    );
    const row = page.getByRole("button", { name: /^Complete Blood Count/ });
    await expect(row).toHaveCount(1);
    await expect(page.getByRole("tree")).toBeHidden();

    // Another tick would take it out again.
    expect(await add("CBC")).toContain("is in the list already");
    expect(await add("Complete Blood Count")).toContain(
      "Complete Blood Count (CBC) Panel (in the list already)",
    );
    await expect(page.getByRole("tree")).toBeHidden();
    await expect(row).toHaveCount(1);

    // "Complete" and "Ordered" are only words in its name here.
    const urgent = [{ field: "Priority", value: "Urgent" }];
    expect(
      await model.calls("fill_form", {
        answers: [{ id, values: [], rest: urgent }],
      }),
    ).toMatch(/^Not all answers were taken:\nNothing was changed in q\d+/);
    const open = await model.calls(
      "press",
      await model.control(/button "Complete Blood Count/),
    );
    expect(open).toMatch(/radio "Urgent"/);
    await expect(filly(page).getByRole("alert")).toHaveCount(0);
  });
});

test.describe("undo in the rows of a list", () => {
  const rest = (fields: Record<string, string>) =>
    Object.entries(fields).map(([field, value]) => ({ field, value }));

  async function prescribe(model: Model, ...medicines: string[]) {
    const form = await readForm(model);
    await model.calls("fill_form", {
      answers: answers(form, { "Was a Teleconsultation Done?": ["YES"] }),
    });
    const id = question(form, "Advice Medicine");
    const fill = (name: string, fields: Record<string, string>) =>
      model.calls("fill_form", {
        answers: [{ id, values: [name], rest: rest(fields) }],
      });
    for (const name of medicines)
      expect(
        await fill(name, {
          Frequency: "1-1-1 (Thrice a day)",
          Duration: "5 days",
        }),
      ).toMatch(/^Answers taken\./);
    return fill;
  }

  test("puts back how long along with how often", async ({ page, model }) => {
    const fill = await prescribe(model, "Paracetamol 500 mg");
    const duration = page.getByRole("textbox", { name: "Duration" });
    await expect(duration).toHaveValue("5 days");
    await fill("Paracetamol 500 mg", { Frequency: "SOS (As needed)" });
    await expect(duration).not.toHaveValue("5 days");
    await model.calls("undo");
    await expect(duration).toHaveValue("5 days");
    await expect(page.getByText("Thrice a day")).toBeVisible();
  });

  test("leaves the row that took its place alone", async ({ page, model }) => {
    const fill = await prescribe(
      model,
      "Paracetamol 500 mg",
      "Ibuprofen 400 mg",
    );
    await fill("Paracetamol 500 mg", { Duration: "7 days" });
    const durations = page.getByRole("textbox", { name: "Duration" });
    await expect(durations).toHaveCount(2);
    await page
      .getByRole("button", { name: "Medication actions" })
      .first()
      .click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remove" })
      .click();
    await expect(durations).toHaveCount(1);
    expect(await model.calls("undo")).toContain("The list has changed since");
    await expect(durations).toHaveValue("5 days");
  });

  test("goes on with one that a noise stopped", async ({ page, model }) => {
    const fill = await prescribe(model, "Paracetamol 500 mg");
    const duration = page.getByRole("textbox", { name: "Duration" });
    for (const [often, days] of [
      ["1-0-1 (Twice a day)", "7 days"],
      ["1-0-0 (Morning only)", "9 days"],
    ])
      expect(
        await fill("Paracetamol 500 mg", { Frequency: often, Duration: days }),
      ).toMatch(/^Answers taken\./);

    const id = await model.asks("undo");
    model.finds("");
    await model.talk();
    expect(await model.answerTo(id)).toContain("Stopped part-way");
    expect(await model.calls("undo")).toContain(": Undone.");
    await expect(page.getByText("Twice a day")).toBeVisible();
    await expect(duration).toHaveValue("7 days");
  });
});
