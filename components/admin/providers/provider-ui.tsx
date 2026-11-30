import { Building2, Tag, Truck } from "lucide-react";

export const inputClass = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600";
export const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50";
export const primaryClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-950 px-4 text-sm font-semibold text-white hover:bg-blue-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50";
export const panelClass = "min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm";
export const iconClass = "inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-800";

export const priceUnits = {
  lb: "por libra",
  kg: "por kilogramo",
  box: "por caja",
  unit: "por unidad",
  fixed: "tarifa fija",
} as const;

export type ProviderDisplay = {
  id: string;
  name: string;
  is_active: boolean;
  use_folios: boolean;
  use_shipping: boolean;
  base_price_amount: number | null;
  base_price_currency: string | null;
  base_price_unit: keyof typeof priceUnits | null;
};

export function providerPrice(provider: ProviderDisplay) {
  if (provider.base_price_amount === null) return null;
  const amount = provider.base_price_amount.toLocaleString("es-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  const unit = provider.base_price_unit ? ` · ${priceUnits[provider.base_price_unit]}` : "";
  return `${amount} ${provider.base_price_currency ?? ""}${unit}`.trim();
}

export function ProviderName({ name }: { name: string }) {
  return <span className="flex min-w-0 items-center gap-3 font-semibold text-slate-950">
    <span className={iconClass}><Building2 size={19} aria-hidden="true" /></span>
    <span className="break-words [overflow-wrap:anywhere]">{name}</span>
  </span>;
}

export function StatusBadge({ active }: { active: boolean }) {
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${active ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-700"}`}>
    <span className="size-2 rounded-full bg-current" aria-hidden="true" />
    {active ? "Activo" : "Archivado"}
  </span>;
}

export function UseBadges({ provider }: { provider: ProviderDisplay }) {
  return <span className="flex flex-wrap gap-1.5">
    {provider.use_folios && <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-800"><Tag size={13} aria-hidden="true" /> Folios</span>}
    {provider.use_shipping && <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-1 text-xs font-medium text-blue-900"><Truck size={13} aria-hidden="true" /> Envíos</span>}
  </span>;
}
