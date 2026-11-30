import { useEffect, useState } from 'react';
import { SLOW_HINT_MS } from '../lib/api';

/** True once `busy` has lasted SLOW_HINT_MS — time to explain that the server may be waking up. */
export function useSlowHint(busy: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    // Turns on after SLOW_HINT_MS while busy; turns back off (next tick) once it isn't.
    const t = setTimeout(() => setSlow(busy), busy ? SLOW_HINT_MS : 0);
    return () => clearTimeout(t);
  }, [busy]);
  return busy && slow;
}
