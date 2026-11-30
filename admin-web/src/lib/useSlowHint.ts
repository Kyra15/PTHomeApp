import { useEffect, useState } from 'react';

/** True once `busy` has lasted `ms` — time to explain that the server may be waking up. */
export function useSlowHint(busy: boolean, ms = 5000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    // Turns on after `ms` while busy; turns back off (next tick) once it isn't.
    const t = setTimeout(() => setSlow(busy), busy ? ms : 0);
    return () => clearTimeout(t);
  }, [busy, ms]);
  return busy && slow;
}
