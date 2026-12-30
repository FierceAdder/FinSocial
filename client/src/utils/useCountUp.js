import { useEffect, useRef, useState } from 'react';

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;

/** Runs a number up (or down) to `value`. The final value is shown at once when motion is reduced. */
export default function useCountUp(value, ms = 900) {
  const [shown, setShown] = useState(() => (still() ? value : 0));
  const from = useRef(shown);
  useEffect(() => {
    const start = from.current;
    if (still() || start === value) {
      from.current = value;
      setShown(value);
      return undefined;
    }
    let frame;
    const began = performance.now();
    const step = (now) => {
      const t = Math.min((now - began) / ms, 1);
      from.current = t === 1 ? value : start + (value - start) * (1 - (1 - t) ** 4);
      setShown(from.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return shown;
}
