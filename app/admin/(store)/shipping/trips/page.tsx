"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Archive, CalendarDays, CircleDollarSign, Loader2, Package, Pencil, Plus, Route, Scale, Star, Trash2, Truck } from "lucide-react";

import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { supabase } from "@/lib/supabase";
import { getShippingTripsWithStats, moveShippingTripToTrash, setDefaultShippingTrip } from "@/lib/services/shipping-trips";
import { getShippingTripStatusLabel, type ShippingTripWithStats } from "@/lib/shipping/types";

type TripSummaryGroup = { category: "box" | "general" | "durable" | "electronics"; label: string | null; transport: string; pieces: number; weightLb: number; missingWeight: number };
type TripSummary = { pieces: number; weightLb: number; groups: TripSummaryGroup[] };

function summaryLabel(group: TripSummaryGroup) {
  const transport = group.transport === "air" ? "Aéreo" : group.transport === "sea" ? "Marítimo" : transportLabel(group.transport);
  if (group.category === "box") return group.label || "Cajas";
  if (group.category === "electronics") return "Teléfonos, tablets y laptops";
  return `${transport} · ${group.category === "durable" ? "duradero" : "comida, aseo, medicina y miscelánea"}`;
}

function pounds(value: number) {
  return new Intl.NumberFormat("es-US", { maximumFractionDigits: 2 }).format(value || 0);
}

function currency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value || 0);
}

function formatDate(value: string | null) {
  if (!value) return "Sin fecha";
  return new Intl.DateTimeFormat("es-US", { dateStyle: "medium" }).format(new Date(value));
}

function transportLabel(mode: string) {
  return ({ air: "Aéreo", sea: "Marítimo", ground: "Terrestre", mixed: "Mixto", other: "Otro" } as Record<string, string>)[mode] || "Otro";
}

function statusClass(status: string) {
  if (status === "completed") return "bg-emerald-100 text-emerald-700";
  if (status === "in_transit") return "bg-blue-100 text-blue-700";
  if (status === "received_cuba" || status === "in_delivery") return "bg-violet-100 text-violet-700";
  if (status === "cancelled") return "bg-rose-100 text-rose-700";
  return "bg-amber-100 text-amber-700";
}

export default function ShippingTripsPage() {
  const { access, isSuperAdmin, store: accessStore, loading: accessLoading } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();
  const activeStore = useMemo(() => (isSuperAdmin ? selectedStore || accessStore : accessStore), [accessStore, isSuperAdmin, selectedStore]);

  const [trips, setTrips] = useState<ShippingTripWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [defaultWorkingId, setDefaultWorkingId] = useState<string | null>(null);
  // Un viaje actual por tipo de transporte (aéreo y marítimo a la vez) o uno solo.
  const [perTransportDefault, setPerTransportDefault] = useState(false);
  // Resumen por concepto de los envíos facturados en cada viaje (módulo Facturación).
  const [summaries, setSummaries] = useState<Record<string, TripSummary>>({});

  const canManage = access?.isSuperAdmin || ["OWNER", "ADMIN", "OPERATIONS"].includes(access?.storeMembership?.role || "");

  useEffect(() => {
    async function load() {
      if (!activeStore?.id) return setLoading(false);
      setLoading(true);
      setError("");
      const [result, flag, folioSummary] = await Promise.all([
        getShippingTripsWithStats(activeStore.id),
        supabase.from("stores").select("trip_default_per_transport").eq("id", activeStore.id)
          .maybeSingle<{ trip_default_per_transport: boolean }>(),
        supabase.rpc("get_billing_trip_summaries", { p_store: activeStore.id }),
      ]);
      setSummaries((folioSummary.data ?? {}) as Record<string, TripSummary>);
      setPerTransportDefault(Boolean(flag.data?.trip_default_per_transport));
      if (result.error) setError(result.error.message || "No se pudieron cargar los viajes.");
      setTrips(result.data || []);
      setLoading(false);
    }
    if (!accessLoading && !storeLoading) void load();
  }, [accessLoading, activeStore?.id, storeLoading]);


  async function trashTrip(trip: ShippingTripWithStats) {
    if (!activeStore?.id) return;
    const detail = trip.stats.total_shipments > 0
      ? ` Este viaje contiene ${trip.stats.total_shipments} envío(s); también se moverán a la papelera.`
      : "";
    if (!window.confirm(`¿Mover “${trip.name}” a la papelera?${detail}`)) return;
    setWorkingId(trip.id);
    setError("");
    const result = await moveShippingTripToTrash(activeStore.id, trip.id, access?.profile?.id);
    if (result.error) setError(result.error.message || "No se pudo mover el viaje a la papelera.");
    else setTrips((current) => current.filter((item) => item.id !== trip.id));
    setWorkingId(null);
  }

  async function markAsDefault(trip: ShippingTripWithStats) {
    if (!activeStore?.id || trip.is_default) return;
    // Este es el viaje que la APK (admin y repartidores) lee como "viaje actual".
    // Si la tienda trabaja con un viaje actual por transporte (aéreo y marítimo
    // a la vez), solo se reemplaza el del mismo tipo.
    const perTransport = perTransportDefault;
    const scope = perTransport ? ` ${transportLabel(trip.transport_mode).toLowerCase()}` : "";
    if (!window.confirm(`¿Marcar “${trip.name}” como el viaje actual${scope}? Dejará de serlo el viaje actual${scope} anterior.`)) return;
    setDefaultWorkingId(trip.id);
    setError("");
    const result = await setDefaultShippingTrip(activeStore.id, trip.id);
    if (result.error) {
      setError(result.error.message || "No se pudo marcar el viaje como predeterminado.");
    } else {
      // Se recarga para reflejar exactamente qué viaje dejó de ser el actual.
      const refreshed = await getShippingTripsWithStats(activeStore.id);
      if (refreshed.error) setTrips((current) => current.map((item) => ({ ...item, is_default: item.id === trip.id || (perTransport && item.is_default && item.transport_mode !== trip.transport_mode) })));
      else setTrips(refreshed.data || []);
    }
    setDefaultWorkingId(null);
  }

  if (loading || accessLoading || storeLoading) {
    return <main className="flex min-h-[60vh] items-center justify-center bg-slate-50"><Loader2 className="animate-spin text-blue-700" size={34} /></main>;
  }

  return (
    <main className="min-h-screen bg-[#f5f7fb] p-4 pb-28 md:p-7">
      <div className="mx-auto max-w-[1500px]">
        <header className="mb-6 overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#061b3a] via-[#0a2d63] to-[#1554a6] p-6 text-white shadow-xl md:p-8">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-blue-100"><Route size={15} /> Operación por viajes</div>
              <h1 className="mt-4 text-3xl font-black md:text-4xl">Viajes de envíos</h1>
              <p className="mt-2 max-w-2xl text-blue-100/80">Cada viaje conserva su lista de paquetes, estados, cobros y estadísticas.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/admin/shipping/trips/trash" className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/10 px-5 py-3 font-black text-white"><Archive size={18}/> Papelera</Link>
              {canManage && <Link href="/admin/shipping/trips/new" className="inline-flex items-center justify-center gap-2 rounded-2xl bg-white px-5 py-3 font-black text-[#061b3a] shadow-lg"><Plus size={19} /> Crear viaje</Link>}
            </div>
          </div>
        </header>

        {error && <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 font-bold text-rose-700">{error}</div>}

        {trips.length === 0 ? (
          <div className="rounded-[2rem] border border-dashed border-slate-300 bg-white p-12 text-center shadow-sm">
            <Truck className="mx-auto text-slate-300" size={52} />
            <h2 className="mt-4 text-2xl font-black text-slate-900">Todavía no hay viajes</h2>
            <p className="mt-2 text-slate-500">Crea el primer viaje para comenzar a registrar sus envíos.</p>
          </div>
        ) : (
          <div className="grid gap-5 xl:grid-cols-2">
            {trips.map((trip) => (
              <article key={trip.id} className="group relative rounded-[2rem] border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl md:p-6">
                <Link href={`/admin/shipping/trips/${trip.id}`} className="absolute inset-0 rounded-[2rem]" aria-label={`Abrir ${trip.name}`} />
                <div className="relative pointer-events-none">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-400">Viaje {trip.trip_number}</p>
                    <h2 className="mt-1 text-2xl font-black text-[#061b3a]">{trip.name}</h2>
                    <p className="mt-2 text-sm font-semibold text-slate-500">{trip.origin || "Origen sin definir"} → {trip.destination || "Destino sin definir"}</p>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className={`w-fit rounded-full px-3 py-1.5 text-xs font-black ${statusClass(trip.status)}`}>{getShippingTripStatusLabel(trip.status)}</span>
                    {trip.is_default && <span className="inline-flex w-fit items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-[10px] font-black uppercase text-amber-800"><Star size={12} className="fill-amber-800" /> Viaje actual{perTransportDefault ? ` ${transportLabel(trip.transport_mode).toLowerCase()}` : ""} (APK)</span>}
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Metric icon={<Package size={17} />} label="Envíos" value={trip.stats.total_shipments.toString()} />
                  <Metric icon={<Scale size={17} />} label="Libras" value={trip.stats.total_weight_lb.toFixed(1)} />
                  <Metric icon={<CircleDollarSign size={17} />} label="Facturado" value={currency(trip.stats.billed_total)} />
                  <Metric icon={<CalendarDays size={17} />} label="Salida" value={formatDate(trip.departure_date)} />
                </div>

                {summaries[trip.id]?.groups.length ? <div className="mt-4 rounded-2xl border border-slate-100 bg-white p-3">
                  <p className="text-[11px] font-black uppercase text-slate-400">Contenido según los folios · {summaries[trip.id].pieces} bultos · {pounds(summaries[trip.id].weightLb)} lb</p>
                  <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
                    {summaries[trip.id].groups.map((group, index) => <li key={index} className="flex justify-between gap-3 rounded-lg bg-slate-50 px-2.5 py-1.5">
                      <span className="min-w-0 truncate font-semibold text-slate-700">{summaryLabel(group)}</span>
                      <span className="shrink-0 font-black text-slate-900">{group.pieces} · {pounds(group.weightLb)} lb
                        {group.missingWeight > 0 && <span className="ml-1 text-amber-700" title="Cajas sin peso real">({group.missingWeight} sin peso)</span>}</span>
                    </li>)}
                  </ul>
                </div> : null}

                <div className="mt-5 flex flex-wrap gap-2 text-xs font-black">
                  <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-emerald-700">{trip.stats.delivered_shipments} entregados</span>
                  <span className="rounded-full bg-amber-50 px-3 py-1.5 text-amber-700">{trip.stats.pending_shipments} pendientes</span>
                  <span className="rounded-full bg-rose-50 px-3 py-1.5 text-rose-700">{trip.stats.issue_shipments} incidencias</span>
                </div>
                </div>
                {canManage && (
                  <div className="relative z-10 mt-5 flex flex-wrap gap-2">
                    <Link href={`/admin/shipping/trips/${trip.id}/edit`} onClick={(event) => event.stopPropagation()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-black text-slate-700 hover:bg-slate-50"><Pencil size={16}/> Editar</Link>
                    {!trip.is_default && trip.status !== "completed" && trip.status !== "cancelled" && (
                      <button type="button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); void markAsDefault(trip); }} disabled={defaultWorkingId === trip.id} className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-black text-amber-800 hover:bg-amber-100 disabled:opacity-50"><Star size={16}/>{defaultWorkingId === trip.id ? "Marcando..." : "Marcar como viaje actual"}</button>
                    )}
                    <button type="button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); void trashTrip(trip); }} disabled={workingId === trip.id} className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2.5 text-sm font-black text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 size={16}/>{workingId === trip.id ? "Moviendo..." : "Mover a papelera"}</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="rounded-2xl bg-slate-50 p-3"><div className="flex items-center gap-2 text-slate-400">{icon}<span className="text-[11px] font-black uppercase">{label}</span></div><p className="mt-2 truncate font-black text-slate-900">{value}</p></div>;
}
