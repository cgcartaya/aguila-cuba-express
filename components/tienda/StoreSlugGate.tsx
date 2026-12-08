"use client";

/* =========================================================
   STORE SLUG GATE

   Las rutas /tienda/... SIN slug (ej. /tienda/combos en un
   dominio con landing, o perlamarketplace.com/tienda) no traen
   la tienda en la URL: se resuelve por dominio/subdominio con
   useStore(). Este componente espera esa resolución y entrega
   el slug a la MISMA implementación que usan las rutas
   /tienda/[slug]/..., para no mantener dos copias de cada página.
========================================================= */

import type { ReactNode } from "react";
import Link from "next/link";
import { useStore } from "@/hooks/useStore";

type StoreSlugGateProps = {
  children: (slug: string) => ReactNode;
};

export default function StoreSlugGate({ children }: StoreSlugGateProps) {
  const { store, loading } = useStore();

  if (loading) {
    return (
      <div
        role="status"
        className="flex min-h-[50vh] items-center justify-center text-sm text-slate-500"
      >
        Cargando tienda…
      </div>
    );
  }

  if (!store?.slug) {
    return (
      <div className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-3 text-center">
        <p className="text-lg font-semibold">Tienda no disponible</p>
        <p className="text-sm text-slate-500">
          No pudimos identificar la tienda de esta dirección.
        </p>
        <Link href="/" className="text-sm font-semibold underline">
          Volver al inicio
        </Link>
      </div>
    );
  }

  return <>{children(store.slug)}</>;
}
