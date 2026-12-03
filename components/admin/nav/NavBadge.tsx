/** Contador rojo de pendientes junto a una opción del menú. */
export default function NavBadge({ count, large = false }: { count?: number; large?: boolean }) {
  if (!count || count <= 0) return null;
  return <span className={`ml-auto flex items-center justify-center rounded-full bg-red-600 px-1.5 font-black text-white ${
    large ? "h-6 min-w-[24px] text-xs" : "h-5 min-w-[20px] text-[11px]"}`}>
    {count > 99 ? "99+" : count}
  </span>;
}
