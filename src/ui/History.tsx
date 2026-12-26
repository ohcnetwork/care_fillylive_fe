import clsx from "clsx";
import { ChevronDown, ChevronLeft, RotateCcw, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  KEPT_COUNT,
  KEPT_HOURS,
  type Recording,
  load,
} from "@/history/recordings";
import { Button } from "@/ui/Button";
import { HEAD } from "@/ui/Menu";
import { Player, clock } from "@/ui/Player";

const KB = 1024;

function sizeOf(bytes: number, language: string) {
  const isLarge = bytes >= KB * KB;
  return new Intl.NumberFormat(language, {
    style: "unit",
    unit: isLarge ? "megabyte" : "kilobyte",
    maximumFractionDigits: isLarge ? 1 : 0,
  }).format(isLarge ? bytes / KB / KB : Math.max(1, bytes / KB));
}

const scrollTo = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: "nearest" });

/** Asks once more, in the place of what was pressed. */
function Sure({
  question,
  action,
  deletes = false,
  className,
  onYes,
  onNo,
}: {
  question: string;
  action: string;
  deletes?: boolean;
  className?: string;
  onYes: () => void;
  onNo: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      ref={scrollTo}
      role="alert"
      className={clsx(
        "space-y-2 px-3 py-2",
        deletes
          ? "border-red-100 bg-red-50 text-red-700"
          : "border-amber-200 bg-amber-50 text-amber-800",
        className,
      )}
    >
      <p className="text-pretty">{question}</p>
      <div className="flex justify-end gap-2">
        <Button look="plain" size="small" onClick={onNo}>
          {t("fillylive__cancel")}
        </Button>
        <Button
          look={deletes ? "danger" : "primary"}
          size="small"
          onClick={onYes}
        >
          {action}
        </Button>
      </div>
    </div>
  );
}

function Row({
  recording,
  patientId,
  onUse,
  onDelete,
}: {
  recording: Recording;
  patientId: string | null;
  onUse: (sound: Blob) => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [asking, setAsking] = useState<"delete" | "patient" | null>(null);
  const { sessionId, segments, mode, from, isDone } = recording;
  const when = new Date(recording.startedAt).toLocaleString(i18n.language, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  const details = [
    [t("fillylive__history_segments"), segments],
    [t("fillylive__history_size"), sizeOf(recording.bytes, i18n.language)],
    [t("fillylive__history_from"), t(`fillylive__history_${from}`)],
    [t("fillylive__history_mode"), mode && t(`fillylive__mode_${mode}`)],
  ];

  const use = async () => {
    const sound = await load(recording.id);
    if (sound) onUse(sound);
  };
  const isOfAnother =
    !!recording.patientId && !!patientId && recording.patientId !== patientId;

  let actions: ReactNode;
  if (asking === "delete")
    actions = (
      <Sure
        deletes
        className="rounded-lg border"
        question={t("fillylive__history_delete_ask")}
        action={t("fillylive__delete")}
        onYes={onDelete}
        onNo={() => setAsking(null)}
      />
    );
  else if (asking === "patient")
    actions = (
      <Sure
        className="rounded-lg border"
        question={t("fillylive__history_other_patient")}
        action={t("fillylive__history_use_here")}
        onYes={() => void use()}
        onNo={() => setAsking(null)}
      />
    );
  else
    actions = (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          look="ink"
          size="small"
          className="flex-1"
          onClick={() => (isOfAnother ? setAsking("patient") : void use())}
        >
          <RotateCcw aria-hidden />
          {t("fillylive__history_use")}
        </Button>
        <Button look="quiet" size="small" onClick={() => setAsking("delete")}>
          <Trash2 aria-hidden />
          {t("fillylive__delete")}
        </Button>
      </div>
    );

  return (
    <li className="border-rule mb-1.5 overflow-hidden rounded-lg border">
      {/* The same name for all: opening one closes the others. */}
      <details
        name="fillylive-recording"
        className="group"
        onToggle={({ currentTarget }) => {
          setIsOpen(currentTarget.open);
          setAsking(null);
        }}
      >
        <summary className="group-open:bg-words/8 group-open:border-rule bg-words/4 hover:bg-words/8 focus-visible:outline-ink flex cursor-pointer list-none items-center gap-2 px-2.5 py-2 transition-colors group-open:border-b focus-visible:outline-2 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{when}</span>
            <span className="text-words/85 block text-[11px]">
              {clock(recording.durationMs)} ·{" "}
              <span className={isDone ? "text-ink" : "text-amber-700"}>
                {t(
                  isDone
                    ? "fillylive__history_done"
                    : "fillylive__history_not_done",
                )}
              </span>
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className="group-open:text-ink text-words/60 size-4 transition-transform group-open:rotate-180"
          />
        </summary>
        {isOpen && (
          <div className="space-y-3 p-2.5">
            <Player recording={recording} />
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
              {details.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-words/85">{label}</dt>
                  <dd className="truncate font-medium">{value ?? "–"}</dd>
                </div>
              ))}
              <div className="col-span-2">
                <dt className="text-words/85">
                  {t("fillylive__history_session")}
                </dt>
                <dd
                  className="truncate font-mono font-medium select-all"
                  title={sessionId}
                >
                  {sessionId || "–"}
                </dd>
              </div>
            </dl>
            {actions}
          </div>
        )}
      </details>
    </li>
  );
}

/** What was said to Filly lately, to play or to use again. */
export function History({
  recordings,
  patientId,
  onBack,
  onUse,
  onDelete,
}: {
  recordings: Recording[];
  patientId: string | null;
  onBack: () => void;
  onUse: (sound: Blob, id: string) => void;
  onDelete: (...ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const [isAsking, setIsAsking] = useState(false);
  return (
    <section aria-label={t("fillylive__history")}>
      <header
        className={`${HEAD} flex items-center justify-between border-b px-2 py-1.5`}
      >
        <button
          type="button"
          autoFocus
          aria-label={t("fillylive__back")}
          title={t("fillylive__back")}
          className="hover:bg-words/8 focus-visible:outline-ink mr-1 flex size-6 items-center justify-center rounded-md focus-visible:outline-2"
          onClick={onBack}
        >
          <ChevronLeft aria-hidden className="size-4" />
        </button>
        <h2 className="flex-1 text-[11px]! font-semibold!">
          {t("fillylive__history")}
        </h2>
        {recordings.length > 0 && !isAsking && (
          <Button
            look="quiet"
            size="small"
            className="h-6! px-2! text-[11px]!"
            onClick={() => setIsAsking(true)}
          >
            {t("fillylive__history_delete_all")}
          </Button>
        )}
      </header>
      {recordings.length > 0 ? (
        <ul className="max-h-72 overflow-y-auto p-1">
          {recordings.map((recording) => (
            <Row
              key={recording.id}
              recording={recording}
              patientId={patientId}
              onUse={(sound) => onUse(sound, recording.id)}
              onDelete={() => onDelete(recording.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="px-3 py-4">{t("fillylive__history_empty")}</p>
      )}
      {isAsking && recordings.length > 0 ? (
        <Sure
          deletes
          className="border-t"
          question={t("fillylive__history_delete_all_ask", {
            count: recordings.length,
          })}
          action={t("fillylive__history_delete_all")}
          onYes={() => {
            setIsAsking(false);
            onDelete(...recordings.map(({ id }) => id));
          }}
          onNo={() => setIsAsking(false)}
        />
      ) : (
        <p className="border-rule text-words/85 border-t px-3 py-1.5 text-[11px] text-pretty">
          {t("fillylive__history_about", {
            most: KEPT_COUNT,
            hours: KEPT_HOURS,
          })}
        </p>
      )}
    </section>
  );
}
