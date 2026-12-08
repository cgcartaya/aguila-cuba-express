"use client";

/* =========================================================
   CABECERA · PLANTILLA SUPERMERCADO

   Franja 1 (oscura, color de la tienda): logo, botón Categorías,
   buscador, moneda y carrito.
   Franja 2 (solo computadora): enlaces de la tienda y WhatsApp.
   Franja 3: categorías como botones sobre el color de la tienda.
   Sin selector de provincia (decisión del producto).
========================================================= */

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, LayoutGrid, MessageCircle, Search, ShoppingCart, X, XCircle } from "lucide-react";

import { useStore } from "@/hooks/useStore";
import { useTiendaSearch } from "@/components/tienda/search/TiendaSearchContext";
import CurrencyFlagSelector from "@/components/tienda/CurrencyFlagSelector";
import { useRestaurantSection } from "@/components/restaurant/RestaurantEntry";
import { RESTAURANT_PATH } from "@/lib/restaurant/section";
import { getStorefrontSearchPath } from "@/lib/storefront/search-navigation";
import {
  getPublicActiveCategoriesByStoreId,
  getPublicStoreSettings,
} from "@/lib/services/settings";
import { normalizeStoreWhatsapp } from "@/lib/utils/store-whatsapp";
import {
  getReadableTextColor,
  getStoreDarkColor,
} from "@/lib/storefront/store-accent";
import type { Category } from "@/components/admin/settings/types";
import { categoryPath, storeBasePath } from "./links";

type Props = {
  cartCount: number;
};

export default function SupermarketHeader({ cartCount }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const searchInput = useRef<HTMLInputElement>(null);
  const { store } = useStore();
  const restaurantSection = useRestaurantSection(store?.slug);
  const { search, setSearch, clearSearch } = useTiendaSearch();
  const searchPath = getStorefrontSearchPath(pathname);

  const [menuOpen, setMenuOpen] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [helpPhone, setHelpPhone] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!store?.id) return () => { active = false; };
    Promise.all([
      getPublicActiveCategoriesByStoreId(store.id),
      getPublicStoreSettings(store.id),
    ]).then(([categoriesResult, settingsResult]) => {
      if (!active) return;
      setCategories((categoriesResult.data as Category[]) || []);
      setHelpPhone(normalizeStoreWhatsapp(settingsResult.data?.whatsapp));
    }).catch(() => {
      if (active) setCategories([]);
    });
    return () => { active = false; };
  }, [store?.id]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!search.trim()) {
      searchInput.current?.focus();
      return;
    }
    searchInput.current?.blur();
    if (pathname.replace(/\/$/, "") !== searchPath) router.push(searchPath);
    else window.scrollTo({ top: 0, behavior: "auto" });
  }

  const base = storeBasePath(store?.slug);
  const brand = store?.primary_color || "#061b3a";
  const dark = getStoreDarkColor(store?.primary_color);
  const brandText = getReadableTextColor(brand);
  const storeName = store?.name?.trim() || "Tienda";
  const showShipping = store?.module_shipping_enabled === true;

  const links = [
    { label: "Inicio", href: base },
    { label: "Productos destacados", href: `${base}/productos-destacados` },
    { label: "Combos", href: `${base}/combos` },
    ...(restaurantSection?.enabled ? [{ label: "Restaurante", href: RESTAURANT_PATH }] : []),
    ...(showShipping ? [{ label: "Rastrear paquete", href: "/rastrear" }] : []),
  ];

  return (
    <header className="sticky top-0 z-50 w-full shadow-[0_6px_18px_rgba(15,23,42,0.18)]">
      <div style={{ backgroundColor: dark }} className="text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-3 py-2.5 md:flex-nowrap md:gap-3 md:px-4 md:py-3">
          <Link href={base} className="flex min-w-0 items-center gap-2.5">
            {store?.logo_url ? (
              <Image
                src={store.logo_url}
                alt={storeName}
                width={40}
                height={40}
                unoptimized
                className="h-10 w-10 shrink-0 rounded-lg bg-white object-contain"
              />
            ) : (
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-lg font-extrabold"
                style={{ backgroundColor: brand, color: brandText }}
              >
                {storeName.charAt(0).toUpperCase()}
              </span>
            )}
            <span className="hidden max-w-[180px] truncate text-[15px] font-extrabold leading-tight sm:block">
              {storeName}
            </span>
          </Link>

          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-controls="supermercado-menu"
            className="flex h-10 items-center gap-2 rounded-lg px-3 text-sm font-bold"
            style={{ backgroundColor: brand, color: brandText }}
          >
            {menuOpen ? <X size={18} /> : <LayoutGrid size={18} />}
            Categorías
            <ChevronDown size={16} className="hidden md:block" />
          </button>

          <form
            role="search"
            aria-label="Buscar en esta tienda"
            onSubmit={submitSearch}
            className="order-last flex h-10 min-w-0 flex-1 basis-[60%] overflow-hidden rounded-lg bg-white md:order-none md:h-11 md:basis-auto"
          >
            <input
              ref={searchInput}
              aria-label="Buscar productos"
              type="search"
              inputMode="search"
              autoComplete="off"
              enterKeyHint="search"
              value={search}
              onChange={(event) => {
                if (!search.trim() && event.target.value.trim() && pathname.replace(/\/$/, "") === searchPath) {
                  window.scrollTo({ top: 0, behavior: "auto" });
                }
                setSearch(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  clearSearch();
                  searchInput.current?.focus();
                }
              }}
              placeholder="Buscar en la tienda…"
              className="h-full min-w-0 flex-1 bg-transparent px-3 text-[16px] text-slate-900 outline-none placeholder:text-slate-400 md:text-[15px]"
            />
            {search.trim().length > 0 && (
              <button
                type="button"
                aria-label="Limpiar búsqueda"
                onClick={() => { clearSearch(); searchInput.current?.focus(); }}
                className="px-2 text-slate-400 hover:text-slate-700"
              >
                <XCircle size={17} />
              </button>
            )}
            <button
              type="submit"
              aria-label="Buscar"
              className="flex w-11 items-center justify-center"
              style={{ backgroundColor: brand, color: brandText }}
            >
              <Search size={19} />
            </button>
          </form>

          <div className="ml-auto flex items-center gap-2 md:ml-0">
            <CurrencyFlagSelector />
            <Link
              href={`${base}/cart`}
              aria-label={`Carrito, ${cartCount} productos`}
              className="relative flex h-10 w-10 items-center justify-center rounded-lg bg-white text-slate-900"
            >
              <ShoppingCart size={22} />
              {cartCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                  {cartCount > 99 ? "99+" : cartCount}
                </span>
              )}
            </Link>
          </div>
        </div>
      </div>

      <div className="hidden text-white md:block" style={{ backgroundColor: dark }}>
        <div className="mx-auto flex max-w-7xl items-center gap-6 border-t border-white/10 px-4 py-2 text-[13px]">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className="text-white/85 hover:text-white hover:underline">
              {link.label}
            </Link>
          ))}
          <span className="flex-1" />
          {helpPhone && (
            <a
              href={`https://wa.me/${helpPhone}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 font-bold text-white"
            >
              <MessageCircle size={16} aria-hidden="true" />
              +{helpPhone}
            </a>
          )}
        </div>
      </div>

      {categories.length > 0 && (
        <nav aria-label="Categorías" className="relative" style={{ backgroundColor: brand }}>
          {/* Desvanecido a la derecha: indica que la barra se puede deslizar. */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 z-10 w-12"
            style={{ background: `linear-gradient(to left, ${brand}, transparent)` }}
          />
          <div className="mx-auto flex max-w-7xl gap-2 overflow-x-auto px-3 py-2 pr-12 [scrollbar-width:none] md:px-4 md:pr-12">
            {categories.map((category) => (
              <Link
                key={category.id}
                href={categoryPath(store?.slug, category.name)}
                className="shrink-0 rounded-md bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-900 hover:bg-slate-100"
              >
                {category.name.trim()}
              </Link>
            ))}
          </div>
        </nav>
      )}

      {menuOpen && (
        <div id="supermercado-menu" className="absolute left-0 right-0 top-full max-h-[70vh] overflow-y-auto border-t border-slate-200 bg-white shadow-xl">
          <div className="mx-auto grid max-w-7xl gap-6 px-4 py-5 md:grid-cols-[1fr_240px]">
            <div>
              <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">Categorías</p>
              <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-4">
                {categories.map((category) => (
                  <li key={category.id}>
                    <Link
                      href={categoryPath(store?.slug, category.name)}
                      onClick={() => setMenuOpen(false)}
                      className="block rounded-lg px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
                    >
                      {category.name.trim()}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <div className="md:border-l md:border-slate-200 md:pl-6">
              <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">La tienda</p>
              <ul className="space-y-1">
                {links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      onClick={() => setMenuOpen(false)}
                      className="block rounded-lg px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
                {helpPhone && (
                  <li>
                    <a
                      href={`https://wa.me/${helpPhone}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-green-700 hover:bg-green-50"
                    >
                      <MessageCircle size={16} aria-hidden="true" />
                      Ayuda por WhatsApp
                    </a>
                  </li>
                )}
              </ul>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
