"use client";

import { useEffect } from "react";

// Último número visto por opción del menú. Vive fuera del componente porque
// el menú se vuelve a montar al navegar y no queremos que pulse cada vez.
const lastSeen = new Map<string, number>();

/**
 * Contador rojo de pendientes junto a una opción del menú. Da un pequeño
 * pulso solo cuando el número cambia (por ejemplo, llega una orden nueva).
 */
export default function NavBadge({ id, count, large = false }: { id: string; count?: number; large?: boolean }) {
  const value = count && count > 0 ? count : 0;
  const previous = lastSeen.get(id);
  const changed = previous !== undefined && previous !== value;
  useEffect(() => { lastSeen.set(id, value); }, [id, value]);

  if (!value) return null;
  return <span key={value} className={`${changed ? "admin-badge-pop " : ""}ml-auto flex items-center justify-center rounded-full bg-red-600 px-1.5 font-black text-white ${
    large ? "h-6 min-w-[24px] text-xs" : "h-5 min-w-[20px] text-[11px]"}`}>
    {value > 99 ? "99+" : value}
  </span>;
}
