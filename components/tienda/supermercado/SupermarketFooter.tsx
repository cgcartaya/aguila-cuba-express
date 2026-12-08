"use client";

/* =========================================================
   PIE DE PÁGINA · PLANTILLA SUPERMERCADO
   Solo enlaces que existen de verdad en la tienda.
========================================================= */

import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageCircle } from "lucide-react";

import { useStore } from "@/hooks/useStore";
import { useRestaurantSection } from "@/components/restaurant/RestaurantEntry";
import { RESTAURANT_PATH } from "@/lib/restaurant/section";
import { getPublicStoreSettings } from "@/lib/services/settings";
import { normalizeStoreWhatsapp } from "@/lib/utils/store-whatsapp";
import { getStoreDarkColor } from "@/lib/storefront/store-accent";
import { storeBasePath } from "./links";

export default function SupermarketFooter() {
  const { store } = useStore();
  const restaurantSection = useRestaurantSection(store?.slug);
  const [helpPhone, setHelpPhone] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!store?.id) return () => { active = false; };
    getPublicStoreSettings(store.id)
      .then(({ data }) => { if (active) setHelpPhone(normalizeStoreWhatsapp(data?.whatsapp)); })
      .catch(() => { if (active) setHelpPhone(null); });
    return () => { active = false; };
  }, [store?.id]);

  const base = storeBasePath(store?.slug);
  const storeName = store?.name?.trim() || "Tienda";
  const year = new Date().getFullYear();

  return (
    <footer className="mt-12 text-white" style={{ backgroundColor: getStoreDarkColor(store?.primary_color) }}>
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-lg font-extrabold">{storeName}</p>
          <p className="mt-2 text-sm text-white/75">Tienda online en Perla Marketplace.</p>
        </div>
        <div>
          <p className="mb-3 text-sm font-bold">Tienda</p>
          <ul className="space-y-2 text-sm text-white/80">
            <li><Link href={base} className="hover:text-white hover:underline">Inicio</Link></li>
            <li><Link href={`${base}/productos-destacados`} className="hover:text-white hover:underline">Productos destacados</Link></li>
            <li><Link href={`${base}/combos`} className="hover:text-white hover:underline">Combos</Link></li>
            <li><Link href={`${base}/cart`} className="hover:text-white hover:underline">Mi carrito</Link></li>
          </ul>
        </div>
        <div>
          <p className="mb-3 text-sm font-bold">Servicios</p>
          <ul className="space-y-2 text-sm text-white/80">
            {store?.module_shipping_enabled === true && (
              <li><Link href="/rastrear" className="hover:text-white hover:underline">Rastrear paquete</Link></li>
            )}
            {restaurantSection?.enabled && (
              <li><Link href={RESTAURANT_PATH} className="hover:text-white hover:underline">Restaurante</Link></li>
            )}
            <li><Link href="/admin" className="hover:text-white hover:underline">Administrar tienda</Link></li>
          </ul>
        </div>
        <div>
          <p className="mb-3 text-sm font-bold">Ayuda</p>
          {helpPhone ? (
            <a
              href={`https://wa.me/${helpPhone}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm font-bold hover:bg-white/20"
            >
              <MessageCircle size={16} aria-hidden="true" />
              WhatsApp +{helpPhone}
            </a>
          ) : (
            <p className="text-sm text-white/75">Escríbenos desde la página de la tienda.</p>
          )}
        </div>
      </div>
      <p className="border-t border-white/10 px-4 py-4 text-center text-xs text-white/70">
        © {year} {storeName}
      </p>
    </footer>
  );
}
