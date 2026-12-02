"use client";

import BillingGate from "@/components/admin/shipping/BillingGate";
import FolioPaymentCatalog from "@/components/admin/shipping/FolioPaymentCatalog";

export default function BillingPaymentMethodsPage() {
  return <BillingGate manage unavailable="Catálogo no disponible.">
    {({ agency }) => <FolioPaymentCatalog key={agency.id} storeId={agency.id} />}
  </BillingGate>;
}
