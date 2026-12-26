import { expect, openLocations, openOverview, startCall, test } from "./care";

test("reads every tab of an encounter and goes back", async ({
  page,
  model,
  read,
  facilityId,
}) => {
  // It opens fifteen tabs, one after another.
  test.slow();
  const overview = await openOverview(page, facilityId, read);
  await startCall(page, model);

  const text = await model.calls("read_tabs");
  const parts = text.split("\n\n");
  const about = (tab: string) =>
    parts.find((part) => part.startsWith(`Tab "${tab}":`));
  expect(about("Overview")).toMatch(/symptoms/i);
  expect(about("Consents")).toContain("No Consents found");
  // Said once, not again with every tab. The last part is what changed on the
  // way back, which can be anything while CARE is still loading.
  const saying = parts
    .slice(0, -1)
    .filter((part) => /Encounter History/.test(part));
  expect(saying).toHaveLength(1);
  await expect(overview).toHaveAttribute("aria-selected", "true");
});

test("stops as soon as the clinician speaks", async ({
  page,
  model,
  read,
  facilityId,
}) => {
  await openOverview(page, facilityId, read);
  await startCall(page, model);
  await model.calls("look", { find: "Add Symptom" });
  const add = await model.control(/link "Add Symptom"/);
  const [reading, press] = await model.decides(["read_tabs"], ["press", add]);
  await model.hears("Wait, that is enough.");

  expect(await model.answerTo(reading)).toContain("the clinician took over");
  expect(await model.answerTo(press)).toContain(
    "Not done: the clinician started speaking",
  );
  expect(await model.summary()).toBe("Not done: Add Symptom.");
  // Where the link leads.
  await expect(page).not.toHaveURL(/questionnaire/);
});

test("says so where there are no tabs", async ({ page, model, facilityId }) => {
  await openLocations(page, facilityId);
  await startCall(page, model);
  expect(await model.calls("read_tabs")).toBe(
    "This page has no tabs. Use read.",
  );
});

test("finds a button by its label and by the words on it", async ({
  page,
  model,
  facilityId,
  read,
}) => {
  await openOverview(page, facilityId, read);
  await startCall(page, model);

  for (const find of ["Symptoms", "Add Symptom"])
    expect(await model.calls("look", { find })).toMatch(/"Add Symptom"/);
});
