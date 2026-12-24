import { useCallback, useEffect, useState } from "react";

// the backend's cooldown, used when the answer carries no Retry-After
const DEFAULT_COOLDOWN_SECONDS = 15;

// the wait after a 429, counted on a clock which does not jump with the device clock
export function useCooldown() {
  const [cooldown, setCooldown] = useState<{ endsAtMs: number; secondsLeft: number } | null>(null);

  const startCooldown = useCallback((retryAfterSeconds: number | null) => {
    const seconds = retryAfterSeconds ?? DEFAULT_COOLDOWN_SECONDS;
    setCooldown({ endsAtMs: performance.now() + seconds * 1_000, secondsLeft: seconds });
  }, []);
  const clearCooldown = useCallback(() => setCooldown(null), []);

  useEffect(() => {
    if (!cooldown) {
      return;
    }
    // timed by the number shown, because a timer can fire just before its full second
    const next = cooldown.secondsLeft - 1;
    const timer = setTimeout(
      () => {
        const secondsLeft = Math.min(
          next,
          Math.ceil((cooldown.endsAtMs - performance.now()) / 1_000),
        );
        setCooldown(secondsLeft > 0 ? { ...cooldown, secondsLeft } : null);
      },
      cooldown.endsAtMs - next * 1_000 - performance.now(),
    );
    return () => clearTimeout(timer);
  }, [cooldown]);

  return { cooldown, startCooldown, clearCooldown };
}
