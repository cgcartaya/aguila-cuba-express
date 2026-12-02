"use client";

import { useState } from "react";
import { CircleDollarSign, X } from "lucide-react";

import CounterPayments from "@/components/admin/shipping/CounterPayments";
import PaymentCollectPanel from "@/components/admin/shipping/PaymentCollectPanel";
import type { Shipment } from "@/lib/shipping/types";

export default function PaymentCollectButton({
  shipment,
  onPaid,
  compact = true,
}: {
  shipment: Shipment;
  onPaid?: (folio: string | null) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);

  const paid = shipment.payment_status === "paid" || Number(shipment.balance_due) <= 0;
  const [showHistory, setShowHistory] = useState(false);
  const close = () => {
    setOpen(false);
    setShowHistory(false);
  };

  if (shipment.billing_folio_id) {
    return <span title="El precio y los cobros de este envío se gestionan en su folio."
      className="inline-flex items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">
      Se cobra en Facturación
    </span>;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-700 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-800"
      >
        <CircleDollarSign size={17} />
        {paid ? "Ver cobros" : compact ? "Cobrar" : "Cobrar envío"}
      </button>

      {open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/55 p-4 backdrop-blur-sm">
          <div className="relative max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-[2rem] bg-white p-6 shadow-2xl md:p-8">
            <button
              type="button"
              onClick={close}
              className="absolute right-4 top-4 rounded-xl border border-slate-200 p-2 text-slate-500 transition hover:bg-slate-50"
              aria-label="Cerrar"
            >
              <X size={18} />
            </button>

            {paid || showHistory ? (
              <>
                <h2 className="pr-10 text-lg font-bold">Pagos del envío</h2>
                <CounterPayments shipmentId={shipment.id} onRecorded={() => {
                  close();
                  onPaid?.(null);
                }} />
                {!paid && <button type="button" onClick={() => setShowHistory(false)}
                  className="mt-4 text-sm font-bold text-blue-700">Volver a opciones de cobro</button>}
              </>
            ) : (
              <>
                <PaymentCollectPanel
                  shipment={{
                    id: shipment.id,
                    storeId: shipment.store_id,
                    trackingCode: shipment.tracking_code || shipment.id,
                    servicePrice: Number(shipment.balance_due),
                    customerPhone: shipment.sender_phone || "",
                  }}
                  onPaid={(folio) => {
                    close();
                    onPaid?.(folio);
                  }}
                />
                <button type="button" onClick={() => setShowHistory(true)}
                  className="mx-auto mt-4 block rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold">
                  Registrar pago combinado o ver cobros
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
