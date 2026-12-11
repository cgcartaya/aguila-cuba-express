"use client";

/* =========================================================
   LAYOUT GENERAL DE LA TIENDA PÚBLICA - HOME ONLY STICKY

   - Header fijo arriba.
   - Categorías sticky SOLO en home:
     /tienda
     /tienda/[slug]
   - En carrito, checkout, producto, categorías, etc. NO aparecen.
========================================================= */

import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";

import Header from "@/components/tienda/Header";
import StickyCategoryTabs from "@/components/tienda/StickyCategoryTabs";
import SupermarketHeader from "@/components/tienda/supermercado/SupermarketHeader";
import SupermarketFooter from "@/components/tienda/supermercado/SupermarketFooter";
import { useStorefrontTemplate } from "@/lib/storefront/templates";
import FloatingCartBar from "@/components/tienda/FloatingCartBar";
import BottomNavigation from "@/components/tienda/BottomNavigation";
import { TiendaSearchProvider } from "@/components/tienda/search/TiendaSearchContext";

import { useCart } from "@/contexts/CartContext";
import { useStore } from "@/hooks/useStore";
import { getPublicActiveCategoriesByStoreId as getActiveCategoriesByStoreId } from "@/lib/services/settings";
import { getStoreBySlug } from "@/lib/services/stores";
import { getStoreAccentColor, getStoreAccentSoft } from "@/lib/storefront/store-accent";

import type { Category } from "@/components/admin/settings/types";
import DeParisLanguageProvider from "@/components/deparis-i18n/DeParisLanguageProvider";

type StoreLayoutProps = {
  children: React.ReactNode;
};

const reservedTiendaRoutes = [
  "cart",
  "checkout",
  "remesas",
  "producto",
  "productos",
  "productos-destacados",
  "combos",
  "categorias",
];


function getStoreSlugFromPathname(pathname: string) {
  const pathParts = pathname.split("/").filter(Boolean);

  const isSlugHomeOrChild =
    pathParts.length >= 2 &&
    pathParts[0] === "tienda" &&
    !reservedTiendaRoutes.includes(pathParts[1]);

  return isSlugHomeOrChild ? pathParts[1] : null;
}

function isPublicStoreHome(pathname: string) {
  const pathParts = pathname.split("/").filter(Boolean);

  const isDefaultHome = pathParts.length === 1 && pathParts[0] === "tienda";

  const isStoreSlugHome =
    pathParts.length === 2 &&
    pathParts[0] === "tienda" &&
    !reservedTiendaRoutes.includes(pathParts[1]);

  return isDefaultHome || isStoreSlugHome;
}

export default function StoreLayout({ children }: StoreLayoutProps) {
  const pathname = usePathname();

  const { cart } = useCart();
  const { store } = useStore();
  const { template } = useStorefrontTemplate();
  const isSupermarket = template === "supermercado";

  const [categories, setCategories] = useState<Category[]>([]);

  const cartCount = cart.reduce((total, item) => {
    return total + item.quantity;
  }, 0);

  const showStickyCategories = isPublicStoreHome(pathname);
  const pathnameStoreSlug = getStoreSlugFromPathname(pathname);

  const isCartPage = pathname.endsWith("/cart") || pathname.includes("/cart/");
  const isCheckoutPage =
    pathname.endsWith("/checkout") || pathname.includes("/checkout/");

  const isRemittancePage = pathname.endsWith("/remesas");
  const hideBottomNavigation = isCheckoutPage || isRemittancePage;
  const hideFloatingCart = isCartPage || isCheckoutPage || isRemittancePage;

  useEffect(() => {
    if (typeof window === "undefined") return;

    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }

    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [pathname]);

  useEffect(() => {
    let mounted = true;

    async function loadCategories() {
      if (!showStickyCategories) {
        setCategories([]);
        return;
      }

      /*
        En tiendas por slug no dependemos solamente de StoreContext.
        Al recargar directamente /tienda/deparis, el contexto puede tardar
        en resolver la tienda y las pestañas sticky quedaban vacías.
      */
      let resolvedStoreId = store?.id || null;

      if (pathnameStoreSlug) {
        const pathnameStore = await getStoreBySlug(pathnameStoreSlug);
        resolvedStoreId = pathnameStore?.id || null;
      }

      if (!resolvedStoreId) {
        if (mounted) setCategories([]);
        return;
      }

      const { data, error } = await getActiveCategoriesByStoreId(
        resolvedStoreId
      );

      if (!mounted) return;

      if (error) {
        console.error("Error cargando categorías sticky:", error);
        setCategories([]);
        return;
      }

      setCategories((data as Category[]) || []);
    }

    loadCategories();

    return () => {
      mounted = false;
    };
  }, [pathnameStoreSlug, showStickyCategories, store?.id]);

  const stickyCategories = useMemo(() => {
    if (!showStickyCategories) return [];

    return [
      {
        name: "Combos",
        color: "var(--store-accent)",
      },
      ...categories.map((category) => ({
        name: category.name,
        color: category.color,
      })),
    ];
  }, [categories, showStickyCategories]);

  const contentTopPadding =
    showStickyCategories && stickyCategories.length > 0
      ? "pt-[106px]"
      : "pt-[58px]";

  // Color de la tienda (opción B): botones, títulos, precios, avisos y navegación.
  const storeAccentStyle = {
    "--store-accent": getStoreAccentColor(store?.primary_color),
    "--store-accent-soft": getStoreAccentSoft(store?.primary_color),
  } as React.CSSProperties;

  const content = (
    <TiendaSearchProvider key={pathnameStoreSlug || "default"}>
      <main
        className="group/store min-h-screen w-full max-w-full overflow-x-clip bg-white pb-24 text-slate-900"
        style={storeAccentStyle}
      >
        {isSupermarket ? (
          // Plantilla Supermercado: cabecera fija en el flujo (sticky) con
          // su propia barra de categorías, por eso no lleva pestañas ni relleno.
          <SupermarketHeader cartCount={cartCount} />
        ) : (
          <>
            <Header cartCount={cartCount} />

            {showStickyCategories && stickyCategories.length > 0 && (
              <StickyCategoryTabs categories={stickyCategories} />
            )}
          </>
        )}

        <div
          className={`mx-auto w-full max-w-7xl px-4 ${isCartPage ? "overflow-x-clip" : "overflow-hidden"} ${isSupermarket ? "" : contentTopPadding}`}
        >
          {children}
        </div>

        {isSupermarket && <SupermarketFooter />}

        {!hideFloatingCart && (
          // En Supermercado el carrito ya está en la cabecera: en computadora sobra.
          isSupermarket ? <div className="md:hidden"><FloatingCartBar /></div> : <FloatingCartBar />
        )}
        {!hideBottomNavigation && <BottomNavigation />}
      </main>
    </TiendaSearchProvider>
  );
  // Opción por tienda (Super Admin → Tienda online): selector de idioma ES/EN.
  const hasLanguageSelector = store?.storefront_language_selector === true;
  return hasLanguageSelector ? <DeParisLanguageProvider floatingSelector>{content}</DeParisLanguageProvider> : content;
}
