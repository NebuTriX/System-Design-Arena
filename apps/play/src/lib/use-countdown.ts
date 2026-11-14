import type { Timestamp } from '@bufbuild/protobuf/wkt';
import { useEffect, useState } from 'react';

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
