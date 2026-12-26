import { useQueryClient } from "@tanstack/react-query";
import { useMatches, useRouter } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { Session, type Source } from "@/agent/session";
import { view } from "@/agent/view";
import { follow, keep, record } from "@/history/record";
import { type Origin, tidy } from "@/history/recordings";
import { type PluginMeta, readConfig } from "@/lib/config";
import { whenIdle } from "@/lib/idle";
import { STANDARD } from "@/lib/settings";
import "@/style/index.css";
import { Bubble } from "@/ui/Bubble";
import { Button } from "@/ui/Button";
import { Corner, Words } from "@/ui/Corner";
import { Countdown } from "@/ui/Countdown";
import { Drawing } from "@/ui/Drawing";
import { Menu } from "@/ui/Menu";
import { Pointer } from "@/ui/Pointer";
import { Question } from "@/ui/Question";
import { site, useSettings } from "@/ui/useSettings";
import { useStand } from "@/ui/useStand";
import { useTwoKeys } from "@/ui/useTwoKeys";

/** What Filly did fades; what it shows stays until the clinician acts. */
const POINTER_MS = 1_200;
const NOTICE_MS = 10_000;

/** Which page this is, whether it is for staff, and what it is about. */
function usePlace() {
  // A string stays equal between router updates, so nothing re-renders.
  const place = useMatches({
    select: (matches) => {
      const area = matches.findLast(
        (match) => (match.context as { area?: string }).area,
      )?.context as { area?: string } | undefined;
      const params = matches.at(-1)?.params as {
        facilityId?: string;
        patientId?: string;
      };
      return JSON.stringify([
        area?.area === "app",
        params?.facilityId ?? "",
        params?.patientId ?? null,
        matches.at(-1)?.pathname,
      ]);
    },
  });
  const [staff, facilityId, patientId, pathname] = JSON.parse(place) as [
    boolean,
    string,
    string | null,
    string,
  ];
  return { staff, facilityId, patientId, pathname };
}

/** The room Filly's words take beside it. */
const WORDS = { width: 330, height: 150 };

export function FillyLive({ __meta }: { __meta?: PluginMeta }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { staff, facilityId, patientId, pathname } = usePlace();
  const { config, settings, user, change } = useSettings({ enabled: staff });
  const isOn = staff && !!settings?.enabled;
  const session = useRef<Session | null>(null);
  const home = useRef<HTMLSpanElement>(null);
  const stand = useStand(settings ?? STANDARD, (place) => change({ place }));
  const now = view.use();
  const { phase, approval, target, drawings, ending } = now;
  const { box, isRight, isLow } = stand;
  /** Whether Filly's words would lie on what it is showing. */
  const isInTheWay = useMemo(() => {
    if (!target) return false;
    const { left, right, top, bottom } = target.element.getBoundingClientRect();
    const across = isRight
      ? right > box.right - WORDS.width && left < box.right
      : left < box.left + WORDS.width && right > box.left;
    const down = isLow
      ? bottom > box.top - WORDS.height && top < box.bottom
      : top < box.bottom + WORDS.height && bottom > box.top;
    return across && down;
  }, [target, box, isRight, isLow]);

  useEffect(() => site.set({ config: readConfig(__meta) }), [__meta]);

  useEffect(() => {
    if (!isOn) session.current?.end();
  }, [isOn]);
  useEffect(() => () => session.current?.end(), []);

  useEffect(() => {
    if (!target || target.why === "show" || approval) return;
    const timer = setTimeout(() => view.set({ target: null }), POINTER_MS);
    return () => clearTimeout(timer);
  }, [target, approval]);

  // What was drawn is about the page it was drawn on.
  useEffect(() => view.set({ drawings: [] }), [pathname]);

  useEffect(() => {
    if (!ending) return;
    const timer = setTimeout(() => view.set({ ending: null }), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [ending]);

  // Old recordings also go when nobody opens the history.
  useEffect(() => {
    if (user) void tidy(user.id).catch(() => {});
  }, [user]);

  const plans = isOn && settings?.mode === "plan";
  useEffect(() => {
    const { connection } = navigator as { connection?: { saveData?: boolean } };
    if (!plans || connection?.saveData) return;
    whenIdle(
      () =>
        void import("@/voice/speech")
          .then(({ prepare }) => prepare())
          .catch(() => {}),
    );
  }, [plans]);

  const pause = useCallback(() => session.current?.pause(), []);

  const begin = (source: Source) => {
    if (!isOn || !facilityId) return;
    const { language, languages } = settings;
    // Fetched now, so the first note is in Filly's hand from the start.
    void document.fonts.load("22px Kalam");
    session.current = new Session(
      { router, queryClient, i18n },
      { ...settings, languages: language ? [language] : languages },
      source,
    );
    void session.current.start(facilityId);
  };
  const originOf = (from: Origin["from"]) => ({
    userId: user!.id,
    patientId,
    from,
  });
  const start = () =>
    begin({
      onListening: (...listening) => {
        if (settings?.history) record(originOf("call"), ...listening);
      },
    });
  const use = (recording: Blob, id?: string) =>
    begin({
      recording,
      onReadable: (...readable) => {
        const [, facts, signal] = readable;
        if (id) follow(id, facts, signal);
        else if (settings?.history)
          void keep(recording, originOf("file"), ...readable);
      },
    });
  const stop = () => session.current?.end();
  const startOrStop = phase === "idle" ? start : stop;
  useTwoKeys(settings?.shortcut ? startOrStop : null);

  if (!isOn || !config || !user) return null;

  return createPortal(
    // An open CARE dialog makes the rest of the page inert, except elements
    // with aria-live. "off" announces nothing by itself.
    <div
      className="care-fillylive-container"
      data-care-fillylive=""
      aria-live="off"
      // Escape here must not close the CARE dialog behind it, and letters must
      // not run CARE's shortcuts.
      onKeyDown={(event) => event.stopPropagation()}
    >
      {drawings.map((drawing) => (
        <Drawing
          key={drawing.id}
          drawing={drawing}
          seconds={settings.noteSeconds}
          onRemove={() =>
            view.set({
              drawings: view.get().drawings.filter((one) => one !== drawing),
            })
          }
        />
      ))}
      {phase !== "idle" && <Pointer view={now} home={home} />}
      <div
        data-corner={stand.corner}
        className="group/stand pointer-events-none fixed z-[70] flex flex-col items-end gap-3 data-[corner$=left]:items-start data-[corner^=top]:flex-col-reverse print:hidden"
        style={stand.style}
      >
        {approval &&
          (approval.countdownMs ? (
            <Countdown
              approval={approval}
              onReach={pause}
              onCancel={() => session.current?.decline()}
            />
          ) : (
            <Question
              key={approval.askedAt}
              approval={approval}
              spokenYes={!now.recorded && settings.saving !== "press_yes"}
              onYes={() => void session.current?.approve(approval)}
              onNo={() => session.current?.decline()}
            />
          ))}
        {!isInTheWay && <Words view={now} />}
        {ending && (
          <Bubble
            role="alert"
            className="pointer-events-auto flex items-center gap-2"
          >
            <p className="flex-1">{t(`fillylive__ended_${ending}`)}</p>
            <Button
              look="ghost"
              className="-mr-2"
              aria-label={t("fillylive__dismiss")}
              onClick={() => view.set({ ending: null })}
            >
              <X aria-hidden />
            </Button>
          </Bubble>
        )}
        {(phase !== "idle" || facilityId) && (
          <Corner
            view={now}
            home={home}
            stand={stand}
            hasShortcut={settings.shortcut}
            isInTheWay={isInTheWay}
            onStart={start}
            onClear={drawings.length ? () => view.set({ drawings: [] }) : null}
            onMute={(muted) => session.current?.setMuted(muted)}
            onStop={stop}
          />
        )}
      </div>
      {phase === "idle" && facilityId && (
        <Menu
          style={stand.menuStyle}
          settings={settings}
          user={user}
          facilityId={facilityId}
          patientId={patientId}
          onChange={change}
          onUse={use}
        />
      )}
    </div>,
    document.body,
  );
}
