import type { Timestamp } from '@bufbuild/protobuf/wkt';
import { useEffect, useRef, useState } from 'react';

/** Milliseconds left until the deadline, refreshed four times a second; undefined without one. */
export function useCountdown(deadline?: Timestamp): number | undefined {
  const end = deadline ? Number(deadline.seconds) * 1000 + Math.floor(deadline.nanos / 1e6) : undefined;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (end === undefined) return;
    const h = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(h);
  }, [end]);
  return end === undefined ? undefined : Math.max(end - now, 0);
}

/**
 * Calls submit once when a clock this screen watched runs out. Opening a match
 * whose time is already up does nothing; neither does a blocked design.
 */
export function useAutoSubmit(left: number | undefined, canSubmit: boolean, submit: () => void): void {
  const saw = useRef(false);
  const done = useRef(false);
  const latest = useRef(submit);
  useEffect(() => {
    latest.current = submit;
    if (left !== undefined && left > 0) saw.current = true;
  });
  useEffect(() => {
    if (left !== 0 || !saw.current || done.current || !canSubmit) return;
    done.current = true;
    latest.current();
  }, [left, canSubmit]);
}
