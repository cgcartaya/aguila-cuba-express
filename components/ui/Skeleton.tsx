import type { CSSProperties } from "react";

/**
 * Bloques de carga con la forma del contenido. El pulso se desactiva si el
 * sistema pide reducir movimiento (motion-safe).
 */
export function Skeleton({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <div aria-hidden="true" style={style} className={"rounded-lg bg-slate-200/70 motion-safe:animate-pulse " + className} />;
}

/** Filas de tabla o lista mientras cargan los datos. */
export function SkeletonRows({ rows = 6, label = "Cargando…", className = "" }: { rows?: number; label?: string; className?: string }) {
  return <div role="status" aria-label={label} className={"overflow-hidden rounded-3xl border border-slate-200 bg-white " + className}>
    <div className="flex gap-4 border-b border-slate-100 bg-slate-50 px-5 py-3.5">
      <Skeleton className="h-3 w-20" /><Skeleton className="h-3 w-32" /><Skeleton className="ml-auto h-3 w-16" />
    </div>
    {Array.from({ length: rows }, (_, index) => <div key={index} className="flex items-center gap-4 border-b border-slate-100 px-5 py-4 last:border-0">
      <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-3.5" style={{ width: `${55 + ((index * 17) % 35)}%` }} />
        <Skeleton className="h-3 w-1/3" />
      </div>
      <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
      <Skeleton className="h-4 w-16" />
    </div>)}
    <span className="sr-only">{label}</span>
  </div>;
}

/** Tarjetas de resumen (totales del dashboard) mientras cargan. */
export function SkeletonCards({ count = 4, className = "" }: { count?: number; className?: string }) {
  return <div aria-hidden="true" className={"grid grid-cols-2 gap-3 lg:grid-cols-4 " + className}>
    {Array.from({ length: count }, (_, index) => <div key={index} className="rounded-2xl border border-slate-200 bg-white p-4">
      <Skeleton className="h-3 w-20" />
      <Skeleton className="mt-3 h-7 w-24" />
    </div>)}
  </div>;
}
