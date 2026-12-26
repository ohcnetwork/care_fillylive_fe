import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { isInSight } from "@/page/places";
import type { Approval } from "@/safety/gate";
import { Button } from "@/ui/Button";
import { HEAD } from "@/ui/Menu";
import { eachFrame } from "@/ui/frames";
import { spotBeside } from "@/ui/spots";

/**
 * Filly's question, beside the button it is about. If that cannot be seen any
 * more, it stays with Filly.
 */
export function Question({
  approval: { action, held, control },
  spokenYes,
  onYes,
  onNo,
}: {
  approval: Approval;
  spokenYes: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const { t } = useTranslation();
  const card = useRef<HTMLDivElement>(null);
  const { element } = control;

  useEffect(
    () =>
      eachFrame(() => {
        const { style } = card.current!;
        const spot =
          isInSight(element, element) &&
          spotBeside(element.getBoundingClientRect(), card.current!);
        style.position = spot ? "fixed" : "relative";
        style.left = spot ? `${spot.x}px` : "0";
        style.top = spot ? `${spot.y}px` : "0";
      }),
    [element],
  );

  const how = t(spokenYes ? "fillylive__say_yes" : "fillylive__press_yes");
  return (
    <div
      ref={card}
      role="alert"
      data-solid=""
      className="fillylive-care bg-paper text-words border-rule animate-fillylive-in pointer-events-auto w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border text-xs shadow-2xl"
    >
      <p
        className={`${HEAD} text-ink! border-b px-3.5 py-2.5 text-[13px]! tracking-normal! text-pretty normal-case!`}
      >
        {action
          ? t(held ? "fillylive__ask_save" : "fillylive__ask", { action })
          : t("fillylive__ask_unnamed")}
      </p>
      <div className="flex items-center gap-2 px-3.5 py-3">
        <p className="flex-1 text-pretty">{control.row || how}</p>
        <Button look="plain" size="small" className="h-8!" onClick={onNo}>
          {t("fillylive__no")}
        </Button>
        <Button look="primary" size="small" className="h-8!" onClick={onYes}>
          {t("fillylive__yes")}
        </Button>
      </div>
    </div>
  );
}
