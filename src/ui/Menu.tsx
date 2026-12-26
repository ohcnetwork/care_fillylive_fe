import { Link } from "@tanstack/react-router";
import {
  ChevronRight,
  History as HistoryIcon,
  Settings2,
  Upload,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { type Recording, list, remove, tidy } from "@/history/recordings";
import type { Choices, Settings } from "@/lib/settings";
import { Button } from "@/ui/Button";
import { History } from "@/ui/History";
import { languageName } from "@/ui/languages";
import { useMicrophones } from "@/ui/useMicrophones";

export const MENU_ID = "care-fillylive-menu";

/** The head of a part of the menu. */
export const HEAD =
  "from-(--fillylive-tint) border-rule text-words/85 bg-linear-to-r to-transparent text-[11px]! font-semibold! tracking-wide uppercase";

const FOCUS =
  "focus-visible:outline-ink has-focus-visible:outline-ink focus-visible:outline-2 focus-visible:-outline-offset-2 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2";
const ROW = `${FOCUS} flex w-full cursor-pointer items-center gap-2 text-left transition-colors hover:bg-words/5`;
const FEATURE = `${ROW} border-rule px-3 py-2.5 not-first:border-t [&_svg]:size-3.5`;

function Choice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="border-rule not-first:border-t">
      <legend className={`${HEAD} float-left w-full border-b px-3 py-2`}>
        {title}
      </legend>
      <div className="clear-both max-h-48 overflow-y-auto p-1">{children}</div>
    </fieldset>
  );
}

const Radio = ({
  label,
  note,
  ...props
}: ComponentProps<"input"> & { label: string; note?: string }) => (
  <label
    className={`${ROW} has-checked:bg-ink/8 has-checked:text-ink rounded-lg px-2 py-1.5 has-checked:font-medium`}
  >
    <input
      type="radio"
      // A ring with a dot in it, as in CARE's other menus.
      className="border-words/40 bg-paper checked:border-ink checked:bg-ink size-3.5 shrink-0 appearance-none rounded-full border checked:bg-none checked:[box-shadow:inset_0_0_0_3px_var(--fillylive-paper)]"
      {...props}
    />
    <span className="flex-1 truncate">{label}</span>
    {note && <span className="text-[11px] font-normal">{note}</span>}
  </label>
);

function Microphones() {
  const { t } = useTranslation();
  const { names, chosen, choose, allow, isBlocked } = useMicrophones({
    asks: true,
  });
  if (!names.length)
    return isBlocked ? (
      <div className="p-2">
        <p role="alert" className="mb-2 text-pretty">
          {t("fillylive__ended_microphone")}
        </p>
        <Button
          look="ink"
          size="small"
          className="w-full"
          onClick={() => void allow()}
        >
          {t("fillylive__try_again")}
        </Button>
      </div>
    ) : (
      <p role="status" className="px-2 py-1.5">
        {t("fillylive__microphone_loading")}
      </p>
    );
  return ["", ...names].map((name) => (
    <Radio
      key={name}
      name="fillylive-microphone"
      label={name || t("fillylive__microphone_default")}
      checked={name === chosen}
      onChange={() => choose(name)}
    />
  ));
}

/** Recordings on this computer, without those that are too old. */
function useRecordings(userId: string) {
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const refresh = useCallback(async () => {
    try {
      await tidy(userId);
      setRecordings(await list(userId));
    } catch {
      // The browser keeps none, so there are none to show.
    }
  }, [userId]);
  useEffect(() => void refresh(), [refresh]);
  return {
    recordings,
    remove: (...ids: string[]) => void remove(...ids).then(refresh),
  };
}

interface MenuProps {
  settings: Settings;
  user: { id: string; username: string };
  facilityId: string;
  patientId: string | null;
  onChange: (choice: Choices) => void;
  /** Has Filly work from a recording. One with an `id` is kept already. */
  onUse: (sound: Blob, id?: string) => void;
}

function Contents({
  settings,
  user,
  facilityId,
  patientId,
  onChange,
  onUse,
}: MenuProps) {
  const { t, i18n } = useTranslation();
  const { recordings, remove } = useRecordings(user.id);
  const [isInHistory, setIsInHistory] = useState(false);

  if (isInHistory)
    return (
      <History
        recordings={recordings}
        patientId={patientId}
        onBack={() => setIsInHistory(false)}
        onUse={onUse}
        onDelete={remove}
      />
    );
  return (
    <>
      <button
        type="button"
        popoverTarget={MENU_ID}
        popoverTargetAction="hide"
        aria-label={t("fillylive__close")}
        title={t("fillylive__close")}
        className={`${FOCUS} hover:bg-words/8 text-words/85 absolute top-1.5 right-2 flex size-6 items-center justify-center rounded-md`}
      >
        <X aria-hidden className="size-3.5" />
      </button>
      <Choice title={t("fillylive__microphone")}>
        <Microphones />
      </Choice>
      {settings.languages.length > 1 && (
        <Choice title={t("fillylive__language")}>
          {[null, ...settings.languages].map((code) => {
            const name = code && languageName(code, i18n.language);
            const own = code && languageName(code);
            return (
              <Radio
                key={code}
                name="fillylive-language"
                label={name ?? t("fillylive__language_detect")}
                note={own && own !== name ? own : undefined}
                checked={settings.language === code}
                onChange={() => onChange({ language: code })}
              />
            );
          })}
        </Choice>
      )}
      <h2 className={`${HEAD} border-y px-3 py-2`}>
        {t("fillylive__other_features")}
      </h2>
      <div>
        <label className={FEATURE}>
          <Upload aria-hidden />
          {t("fillylive__upload")}
          <input
            type="file"
            // Recorders on phones and in browsers make these, which the
            // computer may take for video.
            accept="audio/*,.m4a,.webm"
            className="sr-only"
            onChange={({ target }) => {
              const [file] = target.files ?? [];
              if (file) onUse(file);
            }}
          />
        </label>
        {(settings.history || recordings.length > 0) && (
          <button
            type="button"
            className={FEATURE}
            onClick={() => setIsInHistory(true)}
          >
            <HistoryIcon aria-hidden />
            {t("fillylive__history")}
            {recordings.length > 0 && (
              <span className="bg-words/10 rounded-full px-1.5 text-[10px] leading-4 tabular-nums">
                {recordings.length}
              </span>
            )}
            <ChevronRight aria-hidden className="text-words/60 ml-auto" />
          </button>
        )}
        <Link
          to={`/facility/${facilityId}/users/${user.username}/filly-live`}
          className={FEATURE}
          onClick={() => document.getElementById(MENU_ID)?.hidePopover()}
        >
          <Settings2 aria-hidden />
          {t("fillylive__all_settings")}
        </Link>
      </div>
    </>
  );
}

/** What can be set or used before a call, next to Filly. */
export function Menu({
  style,
  ...props
}: MenuProps & { style: CSSProperties }) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div
      id={MENU_ID}
      popover="auto"
      role="dialog"
      aria-label={t("fillylive__menu")}
      data-solid=""
      className="fillylive-care bg-paper text-words border-rule pointer-events-auto inset-auto m-0 w-64 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border p-0 text-xs shadow-xl"
      style={style}
      onToggle={({ newState, currentTarget, target }) => {
        // The recordings in it open and close as well.
        if (target === currentTarget) setIsOpen(newState === "open");
      }}
    >
      {isOpen && <Contents {...props} />}
    </div>
  );
}
