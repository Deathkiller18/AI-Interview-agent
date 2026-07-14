import { useEffect, useState } from "react";

/** Server-authoritative countdown: seeded from the API's remaining_seconds,
 * ticks locally, re-synced whenever the parent passes a fresh value. */
export function useCountdown(remainingSeconds) {
  const [seconds, setSeconds] = useState(remainingSeconds ?? 0);

  useEffect(() => {
    setSeconds(remainingSeconds ?? 0);
  }, [remainingSeconds]);

  useEffect(() => {
    if (seconds <= 0) return;
    const id = setInterval(() => setSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [seconds > 0]);

  return seconds;
}

export function formatTime(totalSeconds) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
