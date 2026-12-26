import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { type Recording, load } from "@/history/recordings";

export function clock(ms: number) {
  const seconds = Math.round(ms / 1_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Plays a recording. The browser's own controls do not know how long one is,
 * because that is not written in what a microphone recorder makes.
 */
export function Player({
  recording: { id, durationMs },
}: {
  recording: Recording;
}) {
  const { t } = useTranslation();
  const audio = useRef<HTMLAudioElement>(null);
  const [sound, setSound] = useState<string>();
  const [isPlaying, setIsPlaying] = useState(false);
  const [ms, setMs] = useState(0);

  useEffect(() => {
    let url = "";
    let hasLeft = false;
    void load(id)
      .then((blob) => {
        if (!blob || hasLeft) return;
        url = URL.createObjectURL(blob);
        setSound(url);
      })
      .catch(() => {});
    return () => {
      hasLeft = true;
      URL.revokeObjectURL(url);
    };
  }, [id]);

  const toggle = () => {
    if (isPlaying) audio.current!.pause();
    else void audio.current!.play();
  };
  const Icon = isPlaying ? Pause : Play;
  const played = Math.min(ms, durationMs);
  return (
    <div className="bg-words/8 flex items-center gap-2.5 rounded-lg px-2.5 py-2">
      <audio
        ref={audio}
        src={sound}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setMs(0)}
        onTimeUpdate={({ currentTarget }) =>
          setMs(currentTarget.currentTime * 1_000)
        }
      />
      <button
        type="button"
        aria-label={t(isPlaying ? "fillylive__pause" : "fillylive__play")}
        disabled={!sound}
        className="focus-visible:outline-ink bg-words/80 text-paper hover:bg-words flex size-7 shrink-0 items-center justify-center rounded-full shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
        onClick={toggle}
      >
        <Icon aria-hidden fill="currentColor" className="size-3.5" />
      </button>
      <div className="relative h-4 min-w-0 flex-1">
        <div className="bg-words/25 absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full">
          <div
            className="bg-words/80 h-full"
            style={{ width: `${(played / durationMs) * 100}%` }}
          />
        </div>
        <input
          type="range"
          aria-label={t("fillylive__position")}
          aria-valuetext={clock(ms)}
          disabled={!sound}
          className="focus-visible:outline-ink [&::-moz-range-thumb]:bg-words [&::-webkit-slider-thumb]:bg-words absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-full bg-transparent focus-visible:outline-2 [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-track]:bg-transparent [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full"
          max={durationMs}
          step={100}
          value={played}
          onChange={({ target }) => {
            const next = Number(target.value);
            audio.current!.currentTime = next / 1_000;
            setMs(next);
          }}
        />
      </div>
      <span className="text-words/85 shrink-0 text-[11px] tabular-nums">
        {clock(ms)} / {clock(durationMs)}
      </span>
    </div>
  );
}
