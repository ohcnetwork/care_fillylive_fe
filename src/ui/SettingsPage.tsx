import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { view } from "@/agent/view";
import { KEPT_HOURS } from "@/history/recordings";
import { MODES } from "@/lib/config";
import {
  type Choices,
  NOTE_SECONDS,
  SIZE,
  type Saving,
  VOICES,
  savingsAt,
} from "@/lib/settings";
import { Button } from "@/ui/Button";
import { languageName } from "@/ui/languages";
import { useMicrophones } from "@/ui/useMicrophones";
import { useSettings } from "@/ui/useSettings";
import { TWO_KEYS } from "@/ui/useTwoKeys";

/** CARE's focus colour, for the keyboard only, in place of a blue shadow. */
const RING =
  "focus-visible:outline-ring focus:[box-shadow:none] focus-visible:outline-2 focus-visible:outline-offset-2";

const CORNERS = [
  { name: "bottom_right", x: 1, y: 1 },
  { name: "bottom_left", x: 0, y: 1 },
  { name: "top_right", x: 1, y: 0 },
  { name: "top_left", x: 0, y: 0 },
] as const;

/** What a group of settings is about, beside a card with the settings. */
function Group({
  title,
  about,
  children,
}: {
  title: string;
  about: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 sm:flex-row sm:gap-6"
    >
      <div className="text-sm sm:w-1/3 sm:pt-4">
        {/* CARE makes every h2 large. */}
        <h2 className="text-sm! font-semibold!">{title}</h2>
        <p className="text-muted-foreground mt-1 text-pretty">{about}</p>
      </div>
      <div className="bg-card border-border divide-border flex-1 divide-y rounded-lg border px-4 text-sm shadow-xs sm:px-6">
        {children}
      </div>
    </section>
  );
}

function Switch({
  label,
  note,
  ...props
}: ComponentProps<"input"> & { label: string; note: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-4 has-disabled:cursor-not-allowed">
      <span>
        <span className="block font-medium">{label}</span>
        <span className="text-muted-foreground block">{note}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className={clsx(
          RING,
          "bg-input checked:bg-primary before:bg-background text-primary h-6 w-10 shrink-0 cursor-pointer appearance-none rounded-full border-0 disabled:cursor-not-allowed disabled:opacity-50 bg-none! p-0.5 transition-colors before:block before:size-5 before:rounded-full before:shadow before:transition-transform checked:before:translate-x-4",
        )}
        {...props}
      />
    </label>
  );
}

function Select({
  label,
  note,
  ...props
}: ComponentProps<"select"> & { label: string; note?: string }) {
  return (
    <label className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <span>
        <span className="block font-medium">{label}</span>
        {note && <span className="text-muted-foreground block">{note}</span>}
      </span>
      <span className="relative shrink-0 sm:w-56">
        <select
          className={clsx(
            RING,
            "border-input bg-card h-10 w-full cursor-pointer appearance-none truncate rounded-lg border bg-none! pr-9 pl-3 text-sm disabled:cursor-not-allowed disabled:opacity-50",
          )}
          {...props}
        />
        <ChevronDown
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute top-3 right-3 size-4"
        />
      </span>
    </label>
  );
}

/** How large Filly is. It stands on this page, so it shows at once. */
function Size({
  value,
  ...props
}: ComponentProps<"input"> & { value: number }) {
  const { t } = useTranslation();
  const percent = `${value}%`;
  return (
    <label className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <span className="font-medium">{t("fillylive__size")}</span>
      <span className="flex shrink-0 items-center gap-3 sm:w-56">
        <input
          type="range"
          {...SIZE}
          value={value}
          aria-valuetext={percent}
          className="accent-primary focus-visible:outline-ring h-6 min-w-0 flex-1 cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-2"
          {...props}
        />
        <span aria-hidden className="w-10 text-right tabular-nums">
          {percent}
        </span>
      </span>
    </label>
  );
}

/** One of several. */
function Option({
  label,
  note,
  ...props
}: ComponentProps<"input"> & { label: string; note?: string }) {
  return (
    <label className="has-checked:bg-primary/8 has-checked:border-primary/40 border-border flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 has-disabled:cursor-not-allowed">
      <input
        className={clsx(
          RING,
          "text-primary accent-primary border-muted-foreground/50 bg-card checked:bg-primary mt-0.5 size-4 shrink-0",
        )}
        {...props}
      />
      <span>
        <span className="block font-medium">{label}</span>
        {note && <span className="text-muted-foreground block">{note}</span>}
      </span>
    </label>
  );
}

function Microphone() {
  const { t } = useTranslation();
  const { names, chosen, choose, allow, isBlocked } = useMicrophones();
  if (names.length)
    return (
      <Select
        label={t("fillylive__microphone")}
        note={t("fillylive__microphone_about")}
        value={chosen}
        onChange={({ target }) => choose(target.value)}
      >
        <option value="">{t("fillylive__microphone_default")}</option>
        {names.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </Select>
    );
  return (
    <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div>
        <p className="font-medium">{t("fillylive__microphone")}</p>
        <p
          role={isBlocked ? "alert" : undefined}
          className={isBlocked ? "text-destructive" : "text-muted-foreground"}
        >
          {t(
            isBlocked
              ? "fillylive__ended_microphone"
              : "fillylive__microphone_about",
          )}
        </p>
      </div>
      <Button
        className="border-input! text-foreground! bg-card! h-10! font-medium!"
        onClick={() => void allow()}
      >
        {t("fillylive__microphone_choose")}
      </Button>
    </div>
  );
}

/**
 * Where a clinician sets up Filly for themselves, from the menu with their
 * name. Marked as Filly's own, so Filly itself cannot see or change it.
 */
export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const { config, settings, change, isError } = useSettings();
  const isInCall = view.use().phase !== "idle";

  if (!config || !settings) return null;

  const canSpeak = settings.mode === "live";
  const { size, place } = settings;
  const corner = CORNERS.find(({ x, y }) => x === place.x && y === place.y);

  const describe = (saving: Saving) =>
    typeof saving === "number"
      ? { label: t("fillylive__save_after", { seconds: saving }) }
      : {
          label: t(`fillylive__save_${saving}`),
          note: t(`fillylive__save_${saving}_about`),
        };

  const onSwitch =
    (key: keyof Choices) =>
    ({ target }: { target: HTMLInputElement }) =>
      change({ [key]: target.checked });

  return (
    <div
      className="care-fillylive-container text-foreground mx-auto flex max-w-4xl flex-col gap-6 px-4 pt-6 pb-28"
      data-care-fillylive=""
    >
      <header>
        <h1 className="text-xl font-semibold">{t("fillylive__settings")}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {t(
            isInCall
              ? "fillylive__settings_next_call"
              : "fillylive__settings_about",
          )}
        </p>
        {isError && (
          <p role="alert" className="text-destructive mt-1 text-sm">
            {t("fillylive__settings_failed")}
          </p>
        )}
      </header>

      <Group
        title={t("fillylive__settings_filly")}
        about={t("fillylive__settings_filly_about")}
      >
        <Switch
          label={t("fillylive__enabled")}
          note={t("fillylive__enabled_about")}
          checked={settings.enabled}
          onChange={onSwitch("enabled")}
        />
        <Switch
          label={t("fillylive__shortcut", { keys: TWO_KEYS })}
          note={t("fillylive__shortcut_about")}
          checked={settings.shortcut}
          onChange={onSwitch("shortcut")}
        />
        <Size
          value={size}
          onChange={({ target }) => change({ size: Number(target.value) })}
        />
        <Select
          label={t("fillylive__place")}
          note={t("fillylive__place_about")}
          value={corner?.name ?? ""}
          onChange={({ target }) => {
            const { x, y } = CORNERS.find(({ name }) => name === target.value)!;
            change({ place: { x, y } });
          }}
        >
          {!corner && (
            <option value="" disabled>
              {t("fillylive__place_own")}
            </option>
          )}
          {CORNERS.map(({ name }) => (
            <option key={name} value={name}>
              {t(`fillylive__place_${name}`)}
            </option>
          ))}
        </Select>
        <Switch
          label={t("fillylive__history_keep")}
          note={
            config.history
              ? t("fillylive__history_keep_about", { hours: KEPT_HOURS })
              : t("fillylive__history_keep_off")
          }
          disabled={!config.history}
          checked={settings.history}
          onChange={onSwitch("history")}
        />
      </Group>

      <Group
        title={t("fillylive__settings_talking")}
        about={t("fillylive__settings_talking_about")}
      >
        <fieldset className="py-4">
          <legend className="float-left mb-2 w-full font-medium">
            {t("fillylive__mode")}
          </legend>
          <div className="clear-both grid gap-2 sm:grid-cols-2">
            {MODES.map((mode) => (
              <Option
                key={mode}
                type="radio"
                name="fillylive-mode"
                label={t(`fillylive__mode_${mode}`)}
                note={t(`fillylive__mode_${mode}_about`)}
                checked={settings.mode === mode}
                onChange={() => change({ mode })}
              />
            ))}
          </div>
        </fieldset>
        {settings.languages.length > 1 && (
          <Select
            label={t("fillylive__language")}
            note={t("fillylive__language_about")}
            value={settings.language ?? ""}
            onChange={({ target }) =>
              change({ language: target.value || null })
            }
          >
            <option value="">{t("fillylive__language_detect")}</option>
            {settings.languages.map((code) => (
              <option key={code} value={code}>
                {languageName(code, i18n.language)}
              </option>
            ))}
          </Select>
        )}
        <Microphone />
      </Group>

      <Group
        title={t("fillylive__settings_answers")}
        about={t("fillylive__settings_answers_about")}
      >
        <Switch
          label={t("fillylive__speaks")}
          note={t(
            !canSpeak
              ? "fillylive__speaks_plan_about"
              : settings.speaks
                ? "fillylive__speaks_about"
                : "fillylive__speaks_off_about",
          )}
          disabled={!canSpeak}
          checked={canSpeak && settings.speaks}
          onChange={onSwitch("speaks")}
        />
        <Select
          label={t("fillylive__voice")}
          disabled={!canSpeak || !settings.speaks}
          value={settings.voice ?? ""}
          onChange={({ target }) => change({ voice: target.value })}
        >
          <option value="">{t("fillylive__voice_default")}</option>
          {VOICES.map((voice) => (
            <option key={voice} value={voice}>
              {voice[0].toUpperCase() + voice.slice(1)}
            </option>
          ))}
        </Select>
        <Select
          label={t("fillylive__notes")}
          value={settings.noteSeconds}
          onChange={({ target }) =>
            change({ noteSeconds: Number(target.value) })
          }
        >
          {NOTE_SECONDS.map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds
                ? t("fillylive__notes_seconds", { seconds })
                : t("fillylive__notes_until_cleared")}
            </option>
          ))}
        </Select>
      </Group>

      <Group
        title={t("fillylive__settings_saving")}
        about={t("fillylive__settings_saving_about")}
      >
        <div
          role="radiogroup"
          aria-label={t("fillylive__settings_saving")}
          className="flex flex-col gap-2 py-4"
        >
          {savingsAt(config).map((saving) => (
            <Option
              key={saving}
              type="radio"
              name="fillylive-saving"
              {...describe(saving)}
              checked={settings.saving === saving}
              onChange={() => change({ saving })}
            />
          ))}
        </div>
      </Group>
    </div>
  );
}
