"use client";

/* =========================================================
   PLANTILLAS DE LA TIENDA ONLINE

   - "clasica": diseño actual (plan básico). Todas las tiendas.
   - "supermercado": plantilla premium (cabecera oscura, mosaico
     de banners, categorías con foto, ofertas). Se activa por
     tienda desde el panel SaaS (stores.storefront_template).

   Vista previa sin activarla: abrir la tienda con
   ?plantilla=supermercado (o ?plantilla=clasica para salir).
   La elección se recuerda en la pestaña (sessionStorage) para
   que siga al navegar por productos, carrito, etc.
========================================================= */

import { useSyncExternalStore } from "react";
import { useStore } from "@/hooks/useStore";

export type StorefrontTemplateId = "clasica" | "supermercado";

export const STOREFRONT_TEMPLATES: Array<{
  id: StorefrontTemplateId;
  name: string;
  tier: "basica" | "premium";
  description: string;
}> = [
  {
    id: "clasica",
    name: "Clásica",
    tier: "basica",
    description: "Diseño actual: banner, categorías en pestañas, combos y productos.",
  },
  {
    id: "supermercado",
    name: "Supermercado",
    tier: "premium",
    description:
      "Cabecera oscura con categorías, mosaico de banners, categorías con foto, más vendidos y ofertas.",
  },
];

const PREVIEW_KEY = "perla-storefront-template-preview";
const noopSubscribe = () => () => {};

function isTemplateId(value: unknown): value is StorefrontTemplateId {
  return value === "clasica" || value === "supermercado";
}

function readPreview(): StorefrontTemplateId | null {
  if (typeof window === "undefined") return null;
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("plantilla");
    if (isTemplateId(fromUrl)) {
      window.sessionStorage.setItem(PREVIEW_KEY, fromUrl);
      return fromUrl;
    }
    const saved = window.sessionStorage.getItem(PREVIEW_KEY);
    return isTemplateId(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** Plantilla que debe pintar la tienda actual (con vista previa si la hay). */
export function useStorefrontTemplate(): {
  template: StorefrontTemplateId;
  ready: boolean;
  isPreview: boolean;
} {
  const { store, loading } = useStore();
  // La URL y la pestaña solo existen en el navegador: en el servidor no hay vista previa.
  const preview = useSyncExternalStore(noopSubscribe, readPreview, () => null);

  const saved: StorefrontTemplateId = isTemplateId(store?.storefront_template)
    ? store.storefront_template
    : "clasica";
  const template = preview ?? saved;

  return {
    template,
    ready: !loading,
    isPreview: preview !== null && preview !== saved,
  };
}
