"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";

import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { getContrastTextColor, getReadableAccent, normalizeHex, tint, withAlpha } from "@/lib/admin/theme";
import { getSaasSettings, type SaasSettings } from "@/lib/saas/settings-service";

export type AdminBreadcrumb = {
  label: string;
  href?: string;
};

type AdminPageHeaderProps = {
  /** Módulo o sección madre (p. ej. "Facturación"): chip junto al nombre de la agencia. */
  eyebrow?: string;
  badge?: string;
  title: ReactNode;
  description?: ReactNode;
  /** Nombre a mostrar en lugar del de la agencia activa (p. ej. una tienda concreta en el panel SaaS). */
  storeName?: string | null;
  breadcrumbs?: AdminBreadcrumb[];
  actions?: ReactNode;
  /** Indicadores clave de la sección: se muestran dentro del encabezado. */
  stats?: ReactNode;
  /** Ícono del módulo: va dentro del chip del módulo. */
  icon?: LucideIcon;
  className?: string;

  // Compatibilidad con páginas administrativas antiguas.
  actionLabel?: string;
  actionHref?: string;
};

const PLATFORM = { name: "Perla Marketplace", logo: "/perla/favicon-64.png" };
let platformColors: Promise<SaasSettings | null> | null = null;
const loadPlatformColors = () => (platformColors ??= getSaasSettings().catch(() => null));

function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[1][0] : words[0]?.[1] ?? "")).toUpperCase() || "P";
}

/*
 * Encabezado de sección de toda la administración ("tinte suave con indicadores").
 * Fondo con un tinte muy claro del color principal de la agencia y un brillo de su color
 * secundario; logo, nombre de la agencia y chip del módulo; título y descripción siempre
 * neutros. El color de marca solo se usa como texto ya oscurecido a contraste AA, así que
 * ningún color que elija una agencia vuelve ilegible el encabezado. En el panel SaaS se
 * usa la marca de la plataforma.
 */
export default function AdminPageHeader({
  eyebrow,
  badge,
  title,
  description,
  storeName,
  breadcrumbs = [],
  actions,
  stats,
  icon: Icon,
  className = "",
  actionLabel,
  actionHref,
}: AdminPageHeaderProps) {
  const pathname = usePathname() ?? "";
  const platform = pathname.startsWith("/admin/saas") || pathname.startsWith("/admin/stores");
  const { isSuperAdmin, store: accessStore } = useAdminAccess();
  const { store: selectedStore } = useStore();
  const activeStore = isSuperAdmin ? selectedStore || accessStore : accessStore;
  const [platformTheme, setPlatformTheme] = useState<SaasSettings | null>(null);

  useEffect(() => {
    if (!platform) return;
    let active = true;
    void loadPlatformColors().then((value) => { if (active) setPlatformTheme(value); });
    return () => { active = false; };
  }, [platform]);

  const brand = platform
    ? { name: PLATFORM.name, logo: PLATFORM.logo, primary: platformTheme?.primary_color, secondary: platformTheme?.secondary_color }
    : { name: activeStore?.name ?? "", logo: activeStore?.logo_url ?? null, primary: activeStore?.primary_color, secondary: activeStore?.secondary_color };
  const primary = normalizeHex(brand.primary, "#0B1F4D");
  const secondary = normalizeHex(brand.secondary, "#1762BD");
  const background = tint(primary, 0.07);
  const accent = getReadableAccent(primary, background);
  const name = storeName || brand.name;
  const moduleLabel = eyebrow || badge;

  const legacyAction = !actions && actionHref && actionLabel ? (
    <Link href={actionHref}
      className="inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-extrabold shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
      style={{ backgroundColor: accent, color: getContrastTextColor(accent) }}>
      {actionLabel}
    </Link>
  ) : null;

  return (
    <header
      className={`mb-6 overflow-hidden rounded-2xl border ${className}`}
      style={{
        background: `radial-gradient(circle at 92% 0%, ${withAlpha(secondary, 0.12)} 0%, rgba(255,255,255,0) 45%), ${background}`,
        borderColor: withAlpha(primary, 0.16),
      }}
    >
      <div className="space-y-4 px-5 py-5 md:px-7 md:py-6">
        {breadcrumbs.length > 0 && (
          <nav aria-label="Ruta" className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-500">
            <Link href="/admin" className="transition hover:text-slate-800">Inicio</Link>
            {breadcrumbs.map((item) => (
              <span key={`${item.label}-${item.href || "current"}`} className="inline-flex items-center gap-1.5">
                <ChevronRight size={12} aria-hidden="true" className="opacity-70" />
                {item.href
                  ? <Link href={item.href} className="transition hover:text-slate-800">{item.label}</Link>
                  : <span className="text-slate-700">{item.label}</span>}
              </span>
            ))}
          </nav>
        )}

        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-white text-base font-extrabold"
              style={{ color: accent }}>
              {brand.logo
                // eslint-disable-next-line @next/next/no-img-element -- logos de cada agencia en su propio almacenamiento
                ? <img src={brand.logo} alt="" className="h-full w-full object-contain p-1.5" />
                : <span aria-hidden="true">{initials(name)}</span>}
            </span>
            <div className="min-w-0">
              {(name || moduleLabel) && (
                <div className="flex flex-wrap items-center gap-2">
                  {name && <span className="truncate text-sm font-bold text-slate-700">{name}</span>}
                  {moduleLabel && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.12em]"
                      style={{ color: accent }}>
                      {Icon && <Icon size={12} aria-hidden="true" />}
                      {moduleLabel}
                    </span>
                  )}
                </div>
              )}
              <h1 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight text-slate-900 md:text-3xl">{title}</h1>
              {description && <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">{description}</p>}
            </div>
          </div>

          {(actions || legacyAction) && (
            <div className="flex shrink-0 flex-wrap gap-2 [&_a]:min-h-11 [&_button]:min-h-11">
              {actions}
              {legacyAction}
            </div>
          )}
        </div>

        {stats && <div>{stats}</div>}
      </div>
    </header>
  );
}

/** Tarjeta de indicador para `stats` (fondo blanco sobre el tinte del encabezado). */
export function AdminHeaderStat({ label, value, tone }: { label: ReactNode; value: ReactNode; tone?: "accent" | "warning" | "success" }) {
  const color = tone === "warning" ? "text-amber-800" : tone === "success" ? "text-emerald-700" : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-xs font-semibold text-slate-600">{label}</p>
      <p className={`mt-0.5 text-xl font-extrabold tabular-nums ${color}`}>{value}</p>
    </div>
  );
}

/** Botones para `actions` sobre el tinte del encabezado. */
export const adminHeaderButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50";
export const adminHeaderPrimaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white transition hover:bg-[#0b2a55] disabled:opacity-50";

export function AdminHeaderStats({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">{children}</div>;
}
