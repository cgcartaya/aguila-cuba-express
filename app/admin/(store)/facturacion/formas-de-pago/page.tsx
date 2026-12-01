"use client";

import FolioPaymentCatalog from "@/components/admin/shipping/FolioPaymentCatalog";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { canUseWfBilling } from "@/lib/admin/wf-billing";

export default function BillingPaymentMethodsPage() {
  const { access, store, isSuperAdmin, loading } = useAdminAccess();
  const { store: selected, loading: storeLoading } = useStore();
  const agency = isSuperAdmin ? selected || store : store;
  const member = access?.storeMembership;
  if (loading || storeLoading) return <p role="status">Cargando agencia…</p>;
  if (!agency || !canUseWfBilling(agency, member, isSuperAdmin)
    || (!isSuperAdmin && !["OWNER", "ADMIN"].includes(member?.role ?? ""))) {
    return <p className="p-6">Catálogo no disponible.</p>;
  }
  return <FolioPaymentCatalog key={agency.id} storeId={agency.id} />;
}
