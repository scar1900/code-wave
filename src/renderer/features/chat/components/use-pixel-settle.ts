import { useEffect, useRef, useState } from "react";

export type PixelPhase = "running" | "ok" | "error";

export function pixelPhase(running: boolean, isError: boolean): PixelPhase {
  if (running) return "running";
  if (isError) return "error";
  return "ok";
}

/** One-shot landing flash or hit shake. A phase that is already settled on mount stays still. */
export function usePixelSettle(phase: PixelPhase): string {
  const prev = useRef(phase);
  const [klass, setKlass] = useState("");

  useEffect(() => {
    const previous = prev.current;
    prev.current = phase;
    if (previous === phase) return;
    const next =
      previous === "running" && phase === "ok"
        ? "pixel-land"
        : previous === "running" && phase === "error"
          ? "pixel-hit"
          : "";
    if (!next) {
      setKlass("");
      return;
    }
    setKlass(next);
    const timer = window.setTimeout(() => setKlass(""), 320);
    return () => window.clearTimeout(timer);
  }, [phase]);

  return klass;
}
