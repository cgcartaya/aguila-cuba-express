"use client";

import { useEffect, useRef, useState } from "react";

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Número que sube rápido hasta su valor al aparecer y vuelve a animarse
 * (desde el valor anterior) cuando cambia. Con "reducir movimiento" se
 * muestra directo. `format` da el texto final (moneda, cantidad, etc.).
 */
export default function AnimatedNumber({ value, format = n => String(Math.round(n)), duration = 700, className }: {
  value: number; format?: (value: number) => string; duration?: number; className?: string;
}) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);

  useEffect(() => {
    const target = Number.isFinite(value) ? value : 0;
    const start = from.current;
    let frame = 0;
    const begin = performance.now();
    const tick = (now: number) => {
      const progress = reducedMotion() || duration <= 0 ? 1 : Math.min((now - begin) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = start + (target - start) * eased;
      from.current = current;
      setShown(progress < 1 ? current : target);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  // El valor real va en el texto accesible; la cuenta es solo visual.
  return <span className={"tabular-nums " + (className ?? "")} aria-label={format(value)}>
    <span aria-hidden="true">{format(shown)}</span>
  </span>;
}
