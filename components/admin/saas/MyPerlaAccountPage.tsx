"use client";

import { Download, FileText, Loader2, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { supabase } from "@/lib/supabase";

// "Mi cuenta con Perla": lo que la agencia lleva acumulado con la plataforma este mes, sus
// facturas de Perla (con PDF) y el historial de comisiones. Solo lectura: el corte de mes y el
// registro de pagos los hace Perla.

type Invoice = {
  id: string; number: string; status: "pending" | "paid"; issuedOn: string; dueOn: string | null; period: string | null;
  subscription: number | null; orders: number | null; shipping: number | null; total: number; paid: number | null; balance: number;
};
type Account = {
  store: { name: string; plan: string | null; monthlyPrice: number | null; paymentStatus: string | null; nextPaymentDate: string | null; lastPaymentDate: string | null };
  month: string;
  current: { subscription: number; orders: number; shipping: number; total: number; orderCount: number;
    byType: { type: "invoice" | "shipment"; count: number; amount: number }[] };
  unbilledPrevious: { count: number; amount: number };
  rates: { perInvoice: number | null; perShipment: number | null; orderPercent: number | null; orderFixed: number | null };
  invoices: Invoice[];
  openBalance: number;
  history: { month: string; invoices: number; shipments: number; amount: number }[];
};

const usd = (value: number | null | undefined) =>
  new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" }).format(Number(value) || 0);
const monthName = (value: string) => {
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) return value;
  const text = new Date(year, month - 1, 1).toLocaleDateString("es", { month: "long", year: "numeric" });
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const date = (value: string | null) => value ? new Date(value + "T12:00:00").toLocaleDateString("es", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const panel = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";

export default function MyPerlaAccountPage() {
  const { loading: accessLoading, isSuperAdmin, store: accessStore } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();
  const store = useMemo(() => isSuperAdmin ? selectedStore || accessStore : accessStore, [accessStore, isSuperAdmin, selectedStore]);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState("");

  useEffect(() => {
    if (!store?.id) return;
    let active = true;
    void supabase.rpc("get_my_perla_account", { p_store: store.id }).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      setError("");
      setAccount(data as Account);
    });
    return () => { active = false; };
  }, [store?.id]);

  async function download(invoice: Invoice) {
    setDownloading(invoice.id);
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(`/api/admin/perla-invoices/${invoice.id}`, { headers: { Authorization: `Bearer ${data.session?.access_token || ""}` } });
      if (!response.ok) throw new Error(await response.text());
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${invoice.number}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "No se pudo descargar la factura.");
    } finally {
      setDownloading("");
    }
  }

  if (accessLoading || storeLoading || (!account && !error)) {
    return <div className="flex h-64 items-center justify-center text-slate-400"><Loader2 className="animate-spin" size={28} aria-label="Cargando" /></div>;
  }

  const byType = (type: "invoice" | "shipment") => account?.current.byType.find(item => item.type === type);
  const invoices = byType("invoice");
  const shipments = byType("shipment");
  return <main className="mx-auto max-w-5xl space-y-6 p-4 pb-24 sm:p-6">
    <header>
      <h1 className="flex items-center gap-2 text-2xl font-black text-[#061b3a]"><Wallet size={24} aria-hidden="true" />Mi cuenta con Perla</h1>
      <p className="mt-1 text-sm text-slate-500">Lo que llevas acumulado con la plataforma, tus facturas de Perla y su historial. El cierre de cada mes lo hace Perla.</p>
    </header>
    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    {account && <>
      <section className="grid gap-4 md:grid-cols-3" aria-label="Resumen">
        <div className="rounded-2xl bg-[#061b3a] p-5 text-white shadow-sm md:col-span-2">
          <p className="text-sm font-bold text-sky-200">Acumulado en {monthName(account.month.slice(0, 7))} hasta hoy</p>
          <p className="mt-1 text-4xl font-black tabular-nums">{usd(account.current.total)}</p>
          <p className="mt-1 text-xs text-slate-300">Irá en tu próxima factura de Perla.</p>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            {Number(account.current.subscription) > 0 && <Row label="Mensualidad" value={usd(account.current.subscription)} />}
            {invoices && <Row label={`Facturas emitidas (${invoices.count})`} value={usd(invoices.amount)} />}
            {shipments && <Row label={`Envíos (${shipments.count})`} value={usd(shipments.amount)} />}
            {Number(account.current.orders) > 0 && <Row label={`Órdenes de la tienda online (${account.current.orderCount})`} value={usd(account.current.orders)} />}
          </dl>
        </div>
        <div className={panel}>
          <p className="text-sm font-bold text-slate-500">Saldo de facturas pendientes</p>
          <p className={"mt-1 text-3xl font-black tabular-nums " + (account.openBalance > 0 ? "text-red-700" : "text-emerald-700")}>{usd(account.openBalance)}</p>
          <p className="mt-2 text-xs text-slate-500">{account.openBalance > 0 ? "Facturas de Perla emitidas y sin pagar por completo." : "Estás al día con tus facturas de Perla."}</p>
          {account.store.lastPaymentDate && <p className="mt-2 text-xs text-slate-500">Último pago: {date(account.store.lastPaymentDate)}</p>}
          {account.store.nextPaymentDate && <p className="text-xs text-slate-500">Próximo pago: {date(account.store.nextPaymentDate)}</p>}
        </div>
      </section>

      {account.unbilledPrevious.count > 0 && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Además hay {account.unbilledPrevious.count} comisiones de meses anteriores por {usd(account.unbilledPrevious.amount)} que Perla todavía no ha facturado.</p>}

      <section className={panel} aria-label="Tus tarifas">
        <h2 className="text-lg font-black text-[#061b3a]">Tus tarifas con Perla</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Rate label="Mensualidad" value={Number(account.store.monthlyPrice) > 0 ? usd(account.store.monthlyPrice) : "—"} />
          <Rate label="Por factura emitida" value={account.rates.perInvoice ? usd(account.rates.perInvoice) : "—"} />
          <Rate label="Por envío" value={account.rates.perShipment ? usd(account.rates.perShipment) : "—"} />
          <Rate label="Tienda online" value={[account.rates.orderPercent ? `${account.rates.orderPercent}%` : "", account.rates.orderFixed ? `${usd(account.rates.orderFixed)} por orden` : ""].filter(Boolean).join(" + ") || "—"} />
        </dl>
        {(account.rates.orderPercent || account.rates.orderFixed) && <Link href="/admin/comision" className="mt-3 inline-block text-sm font-bold text-indigo-700 hover:underline">Ver detalle de la comisión de la tienda online</Link>}
      </section>

      <section className={panel} aria-label="Facturas de Perla">
        <h2 className="text-lg font-black text-[#061b3a]">Mis facturas de Perla</h2>
        {account.invoices.length === 0 ? <p className="mt-2 text-sm text-slate-500">Todavía no tienes facturas de Perla.</p> : <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="py-2 pr-3">Factura</th><th className="py-2 pr-3">Periodo</th><th className="py-2 pr-3">Emitida</th>
                <th className="py-2 pr-3 text-right">Total</th><th className="py-2 pr-3 text-right">Pendiente</th><th className="py-2 pr-3">Estado</th><th className="py-2"></th></tr>
            </thead>
            <tbody>
              {account.invoices.map(invoice => <tr key={invoice.id} className="border-t border-slate-100">
                <td className="py-2 pr-3 font-mono font-bold">{invoice.number}</td>
                <td className="py-2 pr-3">{invoice.period && /^\d{4}-\d{2}$/.test(invoice.period) ? monthName(invoice.period) : invoice.period || "—"}</td>
                <td className="py-2 pr-3">{date(invoice.issuedOn)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{usd(invoice.total)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{usd(invoice.balance)}</td>
                <td className="py-2 pr-3"><span className={"rounded-full px-2 py-0.5 text-xs font-black " + (invoice.status === "paid" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800")}>
                  {invoice.status === "paid" ? "Pagada" : "Pendiente"}</span></td>
                <td className="py-2 text-right"><button type="button" disabled={downloading === invoice.id} onClick={() => void download(invoice)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  {downloading === invoice.id ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}PDF</button></td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      </section>

      <section className={panel} aria-label="Historial">
        <h2 className="flex items-center gap-2 text-lg font-black text-[#061b3a]"><FileText size={18} aria-hidden="true" />Historial de comisiones (12 meses)</h2>
        {account.history.length === 0 ? <p className="mt-2 text-sm text-slate-500">Sin comisiones por facturas o envíos todavía.</p> : <table className="mt-3 w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="py-2 pr-3">Mes</th><th className="py-2 pr-3 text-right">Facturas</th><th className="py-2 pr-3 text-right">Envíos</th><th className="py-2 text-right">Comisión</th></tr>
          </thead>
          <tbody>
            {account.history.map(item => <tr key={item.month} className="border-t border-slate-100">
              <td className="py-2 pr-3">{monthName(item.month)}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{item.invoices}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{item.shipments}</td>
              <td className="py-2 text-right font-bold tabular-nums">{usd(item.amount)}</td>
            </tr>)}
          </tbody>
        </table>}
      </section>
    </>}
  </main>;
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3 border-t border-white/15 pt-2"><dt className="text-slate-200">{label}</dt><dd className="font-bold tabular-nums">{value}</dd></div>;
}

function Rate({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs font-bold text-slate-500">{label}</dt><dd className="mt-1 font-black text-slate-900">{value}</dd></div>;
}
