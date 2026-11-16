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
 * Submits once when the clock runs out, if `ready`. Only a clock this page
 * watched run down counts, so opening an old match submits nothing.
 */
export function useAutoSubmit(left: number | undefined, ready: boolean, submit: () => void): void {
  const done = useRef(false);
  const sawTimeLeft = useRef(false);
  const submitNow = useRef(submit);
  useEffect(() => {
    submitNow.current = submit;
    if (left !== undefined && left > 0) sawTimeLeft.current = true;
  });
  useEffect(() => {
    if (left !== 0 || !sawTimeLeft.current || done.current || !ready) return;
    done.current = true;
    submitNow.current();
  }, [left, ready]);
}
