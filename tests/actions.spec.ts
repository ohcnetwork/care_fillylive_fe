import { drawn, expect, openLocations, startCall, test } from "./care";

test.beforeEach(async ({ page, model, facilityId }) => {
  await openLocations(page, facilityId);
  await startCall(page, model);
});

test("opens pages and says what changed", async ({ page, model }) => {
  const result = await model.calls(
    "press",
    await model.control(/link "Devices"/),
  );

  expect(result).toContain('Pressed "Devices".');
  expect(result).toContain('screen: "Devices"');
  await expect(page).toHaveURL(/settings\/devices/);
});

test("shows what there is instead, when a control is gone", async ({
  model,
}) => {
  const add = await model.control(/button "Add Location"/);
  await model.calls("press", await model.control(/link "Devices"/));
  const gone = await model.calls("press", add);
  expect(gone).toMatch(/^Nothing was done with e\d+: it is not on the screen/);
  expect(gone).toMatch(/The screen now:\nscreen: "Devices"[^]*"Add Device"/);
  expect(await model.summary()).toMatch(
    /^Nothing was done with e\d+: Add Location\.$/,
  );

  const { ref } = await model.control(/link "Locations"/);
  const wrong = await model.calls("press", { ref, name: "Add Device" });
  expect(wrong).toMatch(/is "Locations.*, not "Add Device"/);
  expect(wrong).toMatch(/\ne\d+ \S+ "Add Device"/);
});

test("fills text and dropdowns and reads them back", async ({
  page,
  model,
}) => {
  await model.calls("press", await model.control(/button "Add Location"/));
  const sheet = page.getByRole("dialog");
  const result = await model.calls("fill", {
    fields: [
      { ref: await model.ref(/textbox "Name"/), value: "Ward Seven" },
      { ref: await model.ref(/combobox "Location Form"/), value: "Ward" },
    ],
  });

  expect(result).toContain("Filled, and read back.");
  expect(result).toMatch(/textbox "Name" = "Ward Seven"/);
  expect(result).toMatch(/combobox "Location Form" = "Ward"/);
  await expect(sheet.getByLabel("Name")).toHaveValue("Ward Seven");
  await expect(sheet.getByRole("combobox").first()).toHaveText("Ward");
});

test("offers the list instead of taking a similar option", async ({
  page,
  model,
}) => {
  await model.calls("press", await model.control(/button "Add Location"/));
  const ref = await model.ref(/combobox "Location Form"/);
  for (const value of ["Helicopter", "War"]) {
    const result = await model.calls("fill", { fields: [{ ref, value }] });
    expect(result).toContain(`No single option is called "${value}"`);
    expect(result).toMatch(/The list has: .*Ward/);
    expect(await model.summary()).toBe(
      `Not all of it was filled in: Location Form: ${value} (not filled in).`,
    );
  }
  const form = page.getByRole("dialog").getByRole("combobox").first();
  await expect(form).not.toHaveText("Ward");

  // The list is still open; naming the option exactly works from here.
  const result = await model.calls("fill", {
    fields: [{ ref, value: "ward" }],
  });
  expect(result).toContain("Filled, and read back.");
});

test("undoes its last change, but not what someone typed since", async ({
  page,
  model,
}) => {
  const search = page.getByPlaceholder("Search by name");
  await search.fill("Lab");
  const ref = await model.ref(/textbox "Search by name"/);
  await model.calls("fill", { fields: [{ ref, value: "Ward" }] });
  await expect(search).toHaveValue("Ward");
  await model.calls("undo");
  await expect(search).toHaveValue("Lab");

  await model.calls("fill", { fields: [{ ref, value: "Ward" }] });
  await search.fill("Pharmacy");
  expect(await model.calls("undo")).toContain("has changed since");
  expect(await model.summary()).toBe("Not all of it was undone.");
  await model.calls("undo");
  expect(await model.summary()).toBe("There is nothing left to undo.");
  await expect(search).toHaveValue("Pharmacy");
});

test("stops when the clinician takes the mouse", async ({ page, model }) => {
  await model.calls("press", await model.control(/button "Add Location"/));
  const name = await model.ref(/textbox "Name"/);
  const form = await model.ref(/combobox "Location Form"/);
  // The dropdown never offers this, so the fill is still looking when we click.
  const id = await model.asks("fill", {
    fields: [
      { ref: name, value: "Ward Seven" },
      { ref: form, value: "Helicopter" },
      { ref: name, value: "Ward Eight" },
    ],
  });
  const field = page.getByRole("dialog").getByLabel("Name");
  await expect(field).toHaveValue("Ward Seven");
  await field.click({ force: true });

  await model.answerTo(id);
  await expect(field).toHaveValue("Ward Seven");
});

test("tells the model what the clinician did by hand", async ({
  page,
  model,
}) => {
  await page.getByRole("button", { name: "Add Location" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await model.hears("what is this");

  await expect
    .poll(() => model.told())
    .toMatch(/Changed on the screen since:[^]*open dialog: "Add Location"/);
});

test("finds and reads text, and shows where something is", async ({
  page,
  model,
}) => {
  expect(await model.calls("read", { find: "Pharmacy" })).toContain("Room");
  expect(await model.calls("look", { find: "add loc" })).toMatch(
    /button "Add Location"/,
  );
  await model.calls("show", { ref: await model.ref(/button "Add Location"/) });
  // Straight lines and round corners, the same distance away on every side.
  const ring = drawn(page, "ring");
  await expect(ring).toHaveAttribute("d", /^M[\d. HVQZ]+$/);
  const button = page.getByRole("button", { name: "Add Location" });
  const line = await ring.evaluate((path: SVGPathElement) => {
    const { x, y } = path.getBBox();
    return { x, y };
  });
  const { x, y } = (await button.boundingBox())!;
  expect(x - line.x).toBeCloseTo(4, 0);
  expect(y - line.y).toBeCloseTo(4, 0);
  await expect(drawn(page, "mouse")).toBeVisible();
});

test("points at what it works on, and goes back when it is done", async ({
  page,
  model,
}) => {
  const [mouse, ring] = [drawn(page, "mouse"), drawn(page, "ring")];
  await model.calls("press", await model.control(/button "Add Location"/));
  await expect(mouse).toBeVisible();

  await model.calls("fill", {
    fields: [{ ref: await model.ref(/textbox "Name"/), value: "Ward Seven" }],
  });
  await expect(mouse).toBeVisible();
  // CARE shows by itself which field has the focus.
  await expect(ring).toHaveAttribute("d", "");
  await expect(page.getByLabel("Name")).toBeFocused();
  await expect(mouse).toBeHidden();
  await expect(drawn(page, "pen")).toBeHidden();

  // Filly moved up, so CARE's own buttons are free.
  await page.getByRole("button", { name: "Create" }).click({ trial: true });
});

test("does not press what changed while it was on its way", async ({
  page,
  model,
}) => {
  const add = page.getByRole("button", { name: "Add Location" });
  const button = await model.control(/button "Add Location"/);
  // As soon as the mouse is there to be seen, which is long before it arrives.
  await add.evaluate((button) => {
    const change = () => {
      const mouse = document.querySelector("[data-fillylive=mouse]")!;
      if (getComputedStyle(mouse).visibility !== "visible")
        return requestAnimationFrame(change);
      button.ariaLabel = "Delete Location";
    };
    change();
  });
  const id = await model.asks("press", button);
  expect(await model.answerTo(id)).toContain("is not on the screen any more");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("keeps passwords and codes on the screen", async ({ page, model }) => {
  await page.evaluate(() => {
    document.querySelector("main")!.insertAdjacentHTML(
      "afterbegin",
      `<input id="pin" aria-label="Door PIN" type="password" value="s3cret" />
       <p>Your backup codes: <code>ABCD-1234</code></p>`,
    );
  });
  await model.calls("look");
  // What "show password" does in CARE.
  await page.evaluate(() =>
    document.getElementById("pin")!.setAttribute("type", "text"),
  );

  expect(await model.calls("look")).not.toContain("s3cret");
  const text = await model.calls("read");
  expect(text).toContain("Your backup codes: (hidden)");
  expect(text).not.toContain("ABCD-1234");
});

test("keeps a menu open that swaps its options for others", async ({
  page,
  model,
}) => {
  // Like CARE's filters, it closes when the focus is no longer in it.
  await page.evaluate(() => {
    const menu = document.createElement("div");
    menu.innerHTML = "<button>Ward type</button>";
    menu.addEventListener("focusin", ({ target }) =>
      queueMicrotask(() => {
        if (!menu.contains(target as Node)) menu.remove();
      }),
    );
    menu.addEventListener("click", () => {
      menu.innerHTML = "<button>Intensive care</button>";
    });
    document.querySelector("main")!.prepend(menu);
  });

  await model.calls("look");
  const result = await model.calls(
    "press",
    await model.control(/button "Ward type"/),
  );
  expect(result).toMatch(/button "Intensive care"/);
});

test("gives up on a button that does nothing", async ({ page, model }) => {
  // CARE's menu comes a little later, and would count as a change.
  await expect(
    page.getByRole("link", { name: "Token Category" }),
  ).toBeVisible();
  await page.evaluate(() => {
    const button = document.createElement("button");
    button.textContent = "Preview";
    document.querySelector("main")!.prepend(button);
  });
  await model.calls("look", { find: "Preview" });
  const button = await model.control(/button "Preview"/);

  expect(await model.calls("press", button)).toContain("Nothing else changed");
  await model.calls("press", button);
  expect(await model.calls("press", button)).toContain("changed nothing twice");
});
