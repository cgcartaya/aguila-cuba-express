import { Suspense } from "react";
import NewShipmentWorkspace from "@/components/admin/shipping/NewShipmentWorkspace";

export default function BillingPage() {
  return <Suspense fallback={<p className="p-6" role="status">Cargando facturación…</p>}>
    <NewShipmentWorkspace billing />
  </Suspense>;
}
