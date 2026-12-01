"use client";

import FolioPaymentCatalog from "@/components/admin/shipping/FolioPaymentCatalog";
import { redirect, useParams } from "next/navigation";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { canAccessAdminPath, folioProvidersHref } from "@/lib/admin/navigation-access";

export default function FolioCatalogPage() {
  const { catalog } = useParams<{ catalog: string }>();
  const { access, store, isSuperAdmin, loading } = useAdminAccess();
  const { store: selected, loading: storeLoading } = useStore();
  const agency = isSuperAdmin ? selected || store : store;

  if (catalog === "proveedores") redirect(folioProvidersHref);

  if (loading || storeLoading) return <p role="status">Cargando agencia…</p>;
  if (catalog !== "formas-de-pago" || agency?.slug !== "luxury-travel-point" || !agency.module_shipping_enabled
    || !canAccessAdminPath("/admin/folios", access?.storeMembership ?? null, isSuperAdmin)) {
    return <p className="p-6">Catálogo no disponible.</p>;
  }
  return <FolioPaymentCatalog key={agency.id} storeId={agency.id} />;
}
