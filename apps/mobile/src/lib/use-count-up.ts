import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

const STEP_MS = 30;

/**
 * Counts from 0 up to `target` over `ms`, so a score lands instead of appearing.
 * Under reduced motion it shows the final number straight away.
 */
export function useCountUp(target: number | undefined, ms = 900): number {
  const [value, setValue] = useState(0);

  useEffect(() => {
    if (target === undefined) return;
    let live = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!live) return;
      if (reduce || target === 0) {
        setValue(target);
        return;
      }
      const steps = Math.max(Math.round(ms / STEP_MS), 1);
      let n = 0;
      timer = setInterval(() => {
        n += 1;
        // Ease out: quick at first, slowing as it lands.
        const t = n / steps;
        setValue(Math.round(target * (1 - (1 - t) * (1 - t))));
        if (n >= steps && timer) clearInterval(timer);
      }, STEP_MS);
    });
    return () => {
      live = false;
      if (timer) clearInterval(timer);
    };
  }, [target, ms]);

  return value;
}
