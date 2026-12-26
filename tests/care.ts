import { type Page, test as base, expect } from "@playwright/test";

import { MEDISPEAK_URL, Model } from "./model";

const PLUGIN_URL =
  process.env.PLUGIN_URL ?? "http://localhost:10131/assets/remoteEntry.js";
export const API_URL = process.env.CARE_API_URL ?? "http://localhost:9000";

/** CARE's fixture administrator. See care_fe/CLAUDE.md. */
export const STAFF = { username: "care-fac-admin", password: "Ohcn@123" };

interface Listing {
  results: { id: string; slug: string; patient: { id: string } }[];
  facilities: { id: string }[];
}

interface Fixtures {
  model: Model;
  /** Reads from CARE's API as the signed-in user. */
  read: (path: string) => Promise<Listing>;
  /** A facility the signed-in user can open. */
  facilityId: string;
  /** Settings on top of the usual ones, as an administrator would enter them. */
  settings: Record<string, unknown>;
  /** What the signed-in user has chosen in Filly's settings. */
  choices: Record<string, unknown>;
  enablePlugin: void;
  keepChoices: void;
}

/**
 * CARE with only this plugin enabled, whatever the server has configured. The
 * backend is real for reading; tests that save must catch the request first,
 * so nothing they do ends up in a database.
 */
export const test = base.extend<Fixtures>({
  // Automatic, because it has to be in place before the page loads.
  model: [
    async ({ page }, use) => {
      const model = new Model(page);
      await model.install();
      await use(model);
    },
    { auto: true },
  ],
  read: async ({ request }, use) => {
    const login = await request.post(`${API_URL}/api/v1/auth/login/`, {
      data: STAFF,
    });
    const headers = { Authorization: `Bearer ${(await login.json()).access}` };
    await use(async (path) =>
      (await request.get(`${API_URL}/api/v1${path}`, { headers })).json(),
    );
  },
  facilityId: async ({ read }, use) => {
    const { facilities } = await read("/users/getcurrentuser/");
    await use(facilities[0].id);
  },
  settings: [{}, { option: true }],
  choices: [{}, { option: true }],
  // Kept here instead of in CARE, so no test finds what another one chose.
  keepChoices: [
    async ({ page, choices }, use) => {
      let kept = choices;
      await page.route("**/users/getcurrentuser/", async (route) => {
        const response = await route.fetch();
        const user = await response.json();
        user.preferences = { ...user.preferences, fillylive: kept };
        await route.fulfill({ response, json: user });
      });
      await page.route("**/users/set_preferences/", (route) => {
        const { preference, value } = route.request().postDataJSON();
        if (preference !== "fillylive") return route.fallback();
        kept = value;
        return route.fulfill({ status: 201 });
      });
      await use();
      // The page may still be reading the user when a test ends.
      await page.unrouteAll({ behavior: "ignoreErrors" });
    },
    { auto: true },
  ],
  enablePlugin: [
    async ({ page, settings }, use) => {
      await page.route("**/api/v1/plug_config/", (route) =>
        route.fulfill({
          json: {
            configs: [
              {
                slug: "care_fillylive_fe",
                meta: {
                  url: PLUGIN_URL,
                  name: "care_fillylive_fe",
                  config: {
                    MEDISPEAK_API_URL: MEDISPEAK_URL,
                    FILLY_LANGUAGES: "en,ml",
                    ...settings,
                  },
                },
              },
            ],
          },
        }),
      );
      // CARE remembers what was picked from its lists, which nothing here needs.
      await page.route("**/valueset/*/add_recent_view/", (route) =>
        route.fulfill({ json: {} }),
      );
      await use();
    },
    { auto: true },
  ],
});

export async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByRole("textbox", { name: /username/i }).fill(STAFF.username);
  await page.getByLabel(/^password$/i).fill(STAFF.password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await expect(
    page.getByRole("heading", { name: /^Good (Morning|Afternoon|Evening)/ }),
  ).toBeVisible();
}

export const filly = (page: Page) => page.locator("[data-care-fillylive]");

/** A CARE page with a list, a search box and a form that saves. */
export async function openLocations(page: Page, facilityId: string) {
  await page.goto(`/facility/${facilityId}/settings/locations`);
  await expect(
    page.getByRole("cell", { name: "Pharmacy", exact: true }),
  ).toBeVisible();
}

/** Opens a clinical form on someone who is being treated right now. */
export async function openForm(
  page: Page,
  read: Fixtures["read"],
  facilityId: string,
  slug: string,
) {
  const [encounters, forms] = await Promise.all([
    read(`/encounter/?facility=${facilityId}&status=in_progress&limit=1`),
    read("/questionnaire/?status=active&subject_type=encounter&limit=50"),
  ]);
  const { id, patient } = encounters.results[0];
  const form = forms.results.find((one) => one.slug === slug)!;
  await page.goto(
    `/facility/${facilityId}/patient/${patient.id}/encounter/${id}/questionnaire/${form.id}`,
  );
  await expect(page.getByLabel("Systolic").first()).toBeVisible();
}

/** The Overview of an encounter in progress. Returns its tab. */
export async function openOverview(
  page: Page,
  facilityId: string,
  read: Fixtures["read"],
) {
  const { results } = await read(
    `/encounter/?facility=${facilityId}&status=in_progress&limit=1`,
  );
  const [{ id, patient }] = results;
  await page.goto(
    `/facility/${facilityId}/patient/${patient.id}/encounter/${id}/updates`,
  );
  const overview = page.getByRole("tab", { name: "Overview" });
  await expect(overview).toHaveAttribute("aria-selected", "true");
  // Among the last things that CARE shows.
  await expect(page.getByRole("link", { name: "Add Symptom" })).toBeVisible();
  return overview;
}

/**
 * Filly's mouse or pen, the timer at its tip, the box around a button, or the
 * ink of a drawing.
 */
export const drawn = (
  page: Page,
  what: "mouse" | "pen" | "timer" | "ring" | "ink",
) => filly(page).locator(`[data-fillylive=${what}]`);

/**
 * Starts a call. With `model`, the clinician says something right away, because
 * the model can do nothing before it is asked.
 */
export async function startCall(page: Page, model?: Model) {
  await filly(page).getByRole("button", { name: "Talk to Filly" }).click();
  await expect(filly(page).getByText("Listening")).toBeVisible();
  if (!model) return;
  await model.hears("Help me with this.");
  await model.asked();
}

export { expect };

/** Catches what CARE would save, so these tests write to no database. */
export async function catchSaves(page: Page, status = 200) {
  const saves: unknown[] = [];
  await page.route("**/api/v1/facility/*/location/**", (route) => {
    if (route.request().method() === "GET") return route.fallback();
    saves.push(route.request().postDataJSON());
    return route.fulfill({
      status,
      json:
        status === 200
          ? { id: "new", name: "Ward Seven" }
          : { errors: [{ msg: "Name is taken" }] },
    });
  });
  return saves;
}

/** What Filly is doing in a call. */
export const status = (page: Page) =>
  filly(page)
    .getByRole("region", { name: "Call with Filly" })
    .getByRole("status");

/** Opens the form, fills it, and presses Create, which has to wait. */
export async function reachSave(model: Model) {
  await model.calls("press", await model.control(/button "Add Location"/));
  await model.calls("fill", {
    fields: [
      { ref: await model.ref(/textbox "Name"/), value: "Ward Seven" },
      { ref: await model.ref(/combobox "Location Form"/), value: "Ward" },
    ],
  });
  return model.calls("press", await model.control(/button "Create"/));
}
