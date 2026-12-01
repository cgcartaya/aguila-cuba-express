"use client";

import { use, useEffect, useMemo, useState } from "react";
import { LUXURY_PICKUP_STORE_SLUG, splitPickupArea } from "@/lib/pickups/luxury-coverage";
import Link from "next/link";
import { ArrowDown, ArrowUp, CheckCircle2, ExternalLink, Loader2, MapPin, MessageCircle, Navigation, Pencil, PlayCircle, Plus, Save, Search, Trash2, X } from "lucide-react";
import { useStore } from "@/hooks/useStore";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import {
  addPickupRequestsToRoute,
  deleteManualPickupRequest,
  getEligiblePickupRequestsForRoute,
  getPickupRoute,
  managePickupRoute,
  removePickupRouteStop,
  reorderPickupRouteStops,
  savePickupRouteDetails,
  updatePickupRouteStatus,
  updatePickupRouteStopStatus,
} from "@/lib/services/pickups";
import { wfCargoStoreSlug } from "@/lib/saas/wfcargo-hosts";
import { pickupAreaLabel } from "@/lib/pickups/itinerary";
import { supportsPublicPickupCheckpoints } from "@/lib/pickups/public-checkpoints";
import PublicItineraryEditor from "@/components/pickups/PublicItineraryEditor";
import RouteSocialPoster from "@/components/pickups/RouteSocialPoster";
import ManualPickupStopModal from "@/components/pickups/ManualPickupStopModal";
import PickupRouteMap from "@/components/maps/PickupRouteMap";
import {
  PICKUP_ROUTE_STATUS_LABELS,
  PICKUP_STOP_STATUS_LABELS,
  type PickupRequest,
  type PickupRoute,
  type PickupRouteStatus,
  type PickupRouteStopStatus,
} from "@/lib/pickups/types";

export default function PickupRouteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { store: selectedStore, loading: storeLoading } = useStore() as any;
  const { store: accessStore, isSuperAdmin, loading: accessLoading } = useAdminAccess();
  const store = isSuperAdmin ? selectedStore || accessStore : accessStore;
  const isLuxury = store?.slug === LUXURY_PICKUP_STORE_SLUG;
  const wfCargo = store?.slug === wfCargoStoreSlug;
  const allowZip = isLuxury || wfCargo;
  const showCheckpoint = supportsPublicPickupCheckpoints(store?.slug);
  const [checkpointArea, setCheckpointArea] = useState("");
  const [route, setRoute] = useState<PickupRoute | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [eligibleRequests, setEligibleRequests] = useState<Array<PickupRequest & { compatible_city: boolean }>>([]);
  const [selectedRequestIds, setSelectedRequestIds] = useState<string[]>([]);
  const [requestSearch, setRequestSearch] = useState("");
  const [eligibleLoading, setEligibleLoading] = useState(false);
  const [addingRequests, setAddingRequests] = useState(false);
  const [requestedForThisRoute, setRequestedForThisRoute] = useState(0);
  const [manualOpen, setManualOpen] = useState(false);
  const [editingManualRequest, setEditingManualRequest] = useState<PickupRequest | null>(null);
  const [stopsView, setStopsView] = useState<"list" | "map">("list");

  async function load() {
    if (!store?.id) return;
    setLoading(true);
    const result = await getPickupRoute(store.id, id);
    const loaded = result.data;
    if (loaded && !loaded.public_itinerary_managed && !loaded.public_itinerary?.length) {
      const legacyCities = Array.from(new Set((loaded.stops || []).flatMap(({ pickup_request: pickup }) => {
        if (!pickup?.city) return [];
        return [pickupAreaLabel(pickup.city, allowZip ? pickup.postal_code : undefined)];
      })));
      loaded.public_itinerary = legacyCities.map((city) => ({ cities: [city], start_time: null, end_time: null }));
    }
    setRoute(loaded);
    setCheckpointArea(loaded?.public_checkpoint?.area || "");
    setError(result.error?.message || "");
    if (result.data) {
      const eligible = await getEligiblePickupRequestsForRoute(store.id, id);
      setRequestedForThisRoute((eligible.data || []).filter((item) => item.internal_notes?.includes(`ROUTE_ID:${id}`)).length);
    }
    setLoading(false);
  }

  useEffect(() => { load(); }, [store?.id, id]);

  const cities = useMemo(() => (route?.public_itinerary_managed || route?.public_itinerary?.length) ? (route.public_itinerary || []).flatMap((group) => group.cities) : Array.from(new Set((route?.stops || []).map((stop) => stop.pickup_request?.city).filter(Boolean))), [route]);
  const completedStops = useMemo(() => (route?.stops || []).filter((stop) => stop.status === "picked_up").length, [route]);
  const activeStops = useMemo(() => (route?.stops || []).filter((stop) => ["en_route", "arrived"].includes(stop.status)).length, [route]);
  const failedStops = useMemo(() => (route?.stops || []).filter((stop) => stop.status === "failed").length, [route]);
  const progress = route?.stops?.length ? Math.round((completedStops / route.stops.length) * 100) : 0;
  const filteredEligibleRequests = useMemo(() => {
    const query = requestSearch.trim().toLowerCase();
    if (!query) return eligibleRequests;
    return eligibleRequests.filter((item) =>
      [item.customer_name, item.request_code, item.city, item.address_line_1, item.postal_code]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query))
    );
  }, [eligibleRequests, requestSearch]);

  async function openAddRequests() {
    if (!store?.id || !route) return;
    setAddOpen(true);
    setEligibleLoading(true);
    setSelectedRequestIds([]);
    setRequestSearch("");
    const result = await getEligiblePickupRequestsForRoute(store.id, route.id);
    setEligibleRequests(result.data);
    setError(result.error?.message || "");
    setEligibleLoading(false);
  }

  async function addSelectedRequests() {
    if (!store?.id || !route || !selectedRequestIds.length) return;
    setAddingRequests(true);
    const result = await addPickupRequestsToRoute({
      storeId: store.id,
      routeId: route.id,
      requestIds: selectedRequestIds,
    });
    setAddingRequests(false);
    if (result.error) return setError(result.error.message);
    setAddOpen(false);
    setSelectedRequestIds([]);
    await load();
  }

  function toggleSelectedRequest(requestId: string) {
    setSelectedRequestIds((current) =>
      current.includes(requestId)
        ? current.filter((id) => id !== requestId)
        : [...current, requestId]
    );
  }

  async function saveInfo() {
    if (!route || !store?.id) return;
    setSaving(true); setError(""); setSuccess("");
    const result = await savePickupRouteDetails(store.id, route);
    setSaving(false);
    if (result.error || !result.data) return setError(result.error?.message || "No se pudieron guardar los cambios.");
    setRoute({ ...route, ...result.data, stops: route.stops });
    setSuccess("Cambios guardados. El estado de la ruta se mantiene.");
  }

  async function changeRouteStatus(status: PickupRouteStatus) {
    if (!route || !store?.id) return;
    const { data: savedRoute, error: updateError } = await updatePickupRouteStatus(route.id, store.id, status);
    if (updateError) return setError(updateError.message);
    setRoute({ ...route, status, updated_at: savedRoute?.updated_at || route.updated_at, is_public: status === "published" ? true : route.is_public });
  }

  async function markCheckpoint(phase: "en_route" | "arrived") {
    if (!route || !checkpointArea) return;
    setSaving(true);
    setError("");
    setSuccess("");
    const result = await managePickupRoute({
      storeId: store.id, routeId: route.id, action: "checkpoint", area: checkpointArea, phase,
    });
    setSaving(false);
    const checkpoint = result.data?.checkpoint;
    if (!checkpoint) return setError(result.error?.message || "No se pudo actualizar el avance.");
    setRoute({ ...route, public_checkpoint: checkpoint, updated_at: checkpoint.updated_at });
    setSuccess("Avance actualizado en el recorrido público.");
  }

  async function moveStop(index: number, direction: -1 | 1) {
    if (!route?.stops) return;
    const target = index + direction;
    if (target < 0 || target >= route.stops.length) return;
    const next = [...route.stops];
    [next[index], next[target]] = [next[target], next[index]];
    next.forEach((item, order) => { item.stop_order = order + 1; });
    setRoute({ ...route, stops: next });
    const result = await reorderPickupRouteStops(route.id, next.map((item) => item.id));
    if (result.error) { setError(result.error.message); load(); }
  }

  async function optimizeOrder() {
    if (!route?.stops || route.stops.length < 3) return;
    const withPoint = route.stops.filter((stop) => stop.pickup_request?.latitude != null && stop.pickup_request?.longitude != null);
    if (withPoint.length < route.stops.length) {
      setError("Hay paradas sin ubicación confirmada; no se pueden incluir en la optimización automática. Corrígelas primero.");
      return;
    }
    if (!confirm(`¿Reordenar las ${route.stops.length} paradas por la ruta más corta calculada? Puedes ajustar manualmente después.`)) return;

    setSaving(true);
    setError("");
    // Nearest-neighbor: parte de la primera parada y siempre salta a la más cercana no visitada.
    const remaining = [...route.stops];
    const ordered = [remaining.shift()!];
    while (remaining.length) {
      const last = ordered[ordered.length - 1].pickup_request!;
      let bestIndex = 0;
      let bestDistance = Infinity;
      remaining.forEach((stop, index) => {
        const distance = haversineKm(last as any, stop.pickup_request as any);
        if (distance < bestDistance) { bestDistance = distance; bestIndex = index; }
      });
      ordered.push(remaining.splice(bestIndex, 1)[0]);
    }
    ordered.forEach((item, order) => { item.stop_order = order + 1; });
    setRoute({ ...route, stops: ordered });
    const result = await reorderPickupRouteStops(route.id, ordered.map((item) => item.id));
    setSaving(false);
    if (result.error) { setError(result.error.message); load(); }
  }

  async function changeStopStatus(stopId: string, status: PickupRouteStopStatus) {
    if (!route?.stops) return;
    const { error: updateError } = await updatePickupRouteStopStatus(stopId, route.id, status);
    if (updateError) return setError(updateError.message);
    setRoute({ ...route, stops: route.stops.map((item) => item.id === stopId ? { ...item, status } : item) });
  }

  async function removeStop(stopId: string) {
    if (!route?.stops || !confirm("¿Quitar esta parada de la ruta?")) return;
    const { error: deleteError } = await removePickupRouteStop(stopId, route.id);
    if (deleteError) return setError(deleteError.message);
    setRoute({ ...route, stops: route.stops.filter((item) => item.id !== stopId) });
  }

  async function deleteManualStop(requestId: string) {
    if (!route || !store?.id) return;
    if (!confirm("¿Eliminar definitivamente esta parada manual? También desaparecerá del historial de recogidas del cliente.")) return;
    const result = await deleteManualPickupRequest({ storeId: store.id, requestId, routeId: route.id });
    if (result.error) return setError(result.error.message);
    await load();
  }

  async function manageRoute(action: "cancel" | "delete" | "complete" | "duplicate") {
    if (!route || !store?.id) return;

    const messages = {
      cancel: "¿Cancelar esta ruta? Las solicitudes no recogidas volverán a Pendientes.",
      delete: "¿Eliminar esta ruta? Las solicitudes no recogidas volverán a Pendientes.",
      complete: "¿Completar esta ruta? Todas las paradas deben estar recogidas, fallidas u omitidas.",
      duplicate: "¿Duplicar la estructura de esta ruta como un nuevo borrador?",
    };

    if (!confirm(messages[action])) return;

    setSaving(true);
    const result = await managePickupRoute({
      storeId: store.id,
      routeId: route.id,
      action,
    });
    setSaving(false);

    if (result.error) return setError(result.error.message);

    if (action === "duplicate" && result.data?.duplicated_route_id) {
      window.location.href = `/admin/pickups/routes/${result.data.duplicated_route_id}`;
      return;
    }

    if (action === "delete") {
      window.location.href = "/admin/pickups/routes";
      return;
    }

    await load();
  }

  if (loading || accessLoading || storeLoading) return <div className="rounded-[2rem] border bg-white p-12 text-center"><Loader2 className="mx-auto animate-spin" /></div>;
  if (!route) return <div className="rounded-[2rem] border bg-white p-12 text-center font-black">Ruta no encontrada.</div>;

  return <div className="space-y-5 pb-[calc(8rem+env(safe-area-inset-bottom))] lg:pb-6">
    <header className="overflow-hidden rounded-[2rem] bg-[#071d43] p-6 text-white sm:p-8">
      <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end"><div><Link href="/admin/pickups/routes" className="text-sm font-black text-blue-200">← Volver a rutas</Link><div className="mt-3 flex flex-wrap items-center gap-3"><h1 className="text-3xl font-black sm:text-4xl">{route.name}</h1><span className="rounded-full bg-white/10 px-3 py-1 text-xs font-black uppercase tracking-wider text-blue-100">{PICKUP_ROUTE_STATUS_LABELS[route.status]}</span></div><p className="mt-2 text-blue-100/75">{route.route_date} · {cities.length} ciudades · {route.stops?.length || 0} recogidas de clientes</p></div><div className="flex flex-wrap gap-3"><select aria-label="Estado de la ruta" disabled={saving} value={route.status} onChange={(e) => changeRouteStatus(e.target.value as PickupRouteStatus)} className="rounded-2xl bg-white px-4 py-3 font-black text-[#071d43]">{Object.entries(PICKUP_ROUTE_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>{route.status === "published" && <button onClick={() => changeRouteStatus("in_progress")} className="inline-flex items-center gap-2 rounded-2xl bg-emerald-500 px-5 py-3 font-black"><PlayCircle size={18} /> Iniciar recorrido</button>}<button onClick={saveInfo} disabled={saving || ["completed", "cancelled"].includes(route.status)} className="inline-flex items-center gap-2 rounded-2xl bg-red-600 px-5 py-3 font-black"><Save size={18} /> Guardar</button></div></div>
      <div className={`mt-5 grid grid-cols-2 gap-3 ${route.stops?.length ? "sm:grid-cols-5" : "sm:grid-cols-2"}`}><Metric label="Ciudades del recorrido" value={cities.length} /><Metric label="Recogidas asignadas" value={route.stops?.length || 0} />{Boolean(route.stops?.length) && <><Metric label="Recogidas" value={completedStops} /><Metric label="En proceso" value={activeStops} /><Metric label="Fallidas" value={failedStops} /></>}</div>
      {Boolean(route.stops?.length) && <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-emerald-400 transition-all" style={{ width: `${progress}%` }} /></div>}
    </header>

    {error && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 font-bold text-red-700">{error}</div>}

    {success && <p role="status" className="rounded-2xl bg-emerald-50 p-4 font-bold text-emerald-800">{success}</p>}
    <PublicItineraryEditor storeId={store.id} allowZip={allowZip} zipExample={wfCargo ? "Ej. Port Saint Lucie 34952" : undefined} groups={route.public_itinerary || []}
      onChange={(groups) => { setRoute({ ...route, public_itinerary: groups }); setSuccess(""); }}
      onSave={saveInfo} saving={saving} isPublic={route.is_public}
      readOnly={["completed", "cancelled"].includes(route.status)} saveError={error} saveSuccess={success} />


    {showCheckpoint && route.status === "in_progress" && route.is_public && (
      <section className="space-y-4 rounded-3xl border border-blue-100 bg-white p-5">
        <h2 className="text-xl font-black">Actualizar avance público</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 font-bold">Próxima zona o parada
            <select className="rounded-xl border p-2" value={checkpointArea} onChange={(event) => setCheckpointArea(event.target.value)}>
              <option value="">Selecciona una parada</option>
              {cities.map((area) => area && <option key={area}>{area}</option>)}
            </select>
          </label>
          <button className="rounded-xl bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-40" disabled={!checkpointArea || saving} onClick={() => markCheckpoint("en_route")}>En camino</button>
          <button className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white disabled:opacity-40" disabled={!checkpointArea || saving} onClick={() => markCheckpoint("arrived")}>Llegamos</button>
        </div>
        {route.public_checkpoint && <p className="text-sm font-semibold">
          {route.public_checkpoint.phase === "arrived" ? "Llegamos a" : "En camino a"} {route.public_checkpoint.area}
        </p>}
        {checkpointArea && <ul className="space-y-2">{(route.stops || []).flatMap((stop) => {
          const pickup = stop.pickup_request;
          const { city, zip } = splitPickupArea(checkpointArea);
          if (!pickup || ["picked_up", "failed", "skipped"].includes(stop.status) ||
            city.toLowerCase() !== pickup.city?.toLowerCase() ||
            (zip && pickup.postal_code?.slice(0, 5) !== zip)) return [];
          const phone = pickup.phone.replace(/\D/g, "");
          if (!phone) return [];
          const message = `Hola ${pickup.customer_name}, somos ${wfCargo ? "WF Cargo Envíos" : "Luxury Travel Point"}. Vamos en camino para tu recogida ${pickup.request_code} en ${checkpointArea}.`;
          return [<li key={stop.id}>
            <a className="font-bold text-emerald-700 underline" href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
              Avisar por WhatsApp a {pickup.customer_name}
            </a>
          </li>];
        })}</ul>}
      </section>
    )}

    {requestedForThisRoute > 0 && (
      <button onClick={openAddRequests} className="flex w-full items-center justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-left transition hover:bg-amber-100">
        <span><span className="block font-black text-amber-900">{requestedForThisRoute === 1 ? "Hay 1 nueva solicitud para esta ruta" : `Hay ${requestedForThisRoute} nuevas solicitudes para esta ruta`}</span><span className="mt-1 block text-sm font-bold text-amber-700">Entraron desde el botón público “Reservar en esta ruta”.</span></span>
        <span className="shrink-0 rounded-xl bg-amber-900 px-4 py-2 text-sm font-black text-white">Revisar y agregar</span>
      </button>
    )}

    <details className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
      <summary className="cursor-pointer font-black text-[#071d43]">Recogidas de clientes y datos de la ruta · {route.stops?.length || 0} asignadas</summary>
      <p className="mt-2 text-sm text-slate-500">Añade clientes, gestiona sus recogidas o cambia conductor y vehículo. Esto no añade ciudades al anuncio automáticamente.</p>
    <div className="mt-5 grid items-start gap-6 xl:grid-cols-[320px_1fr]">
      <section className="h-fit rounded-[2rem] border border-slate-200 bg-white p-6 shadow-sm xl:sticky xl:top-6">
        <h2 className="text-xl font-black">Datos de la ruta</h2>
        <div className="mt-5 space-y-4"><Field label="Nombre"><input className="input" value={route.name} onChange={(e) => setRoute({ ...route, name: e.target.value })} /></Field><Field label="Fecha"><input className="input" type="date" value={route.route_date} onChange={(e) => setRoute({ ...route, route_date: e.target.value })} /></Field><Field label="Conductor"><input className="input" value={route.driver_name || ""} onChange={(e) => setRoute({ ...route, driver_name: e.target.value })} /></Field><Field label="Teléfono"><input className="input" value={route.driver_phone || ""} onChange={(e) => setRoute({ ...route, driver_phone: e.target.value })} /></Field><Field label="Vehículo"><input className="input" value={route.vehicle_name || ""} onChange={(e) => setRoute({ ...route, vehicle_name: e.target.value })} /></Field><Field label="Resumen público"><textarea className="input min-h-24" value={route.public_summary || ""} onChange={(e) => setRoute({ ...route, public_summary: e.target.value })} placeholder="Ej. Ciudades y horarios del recorrido" /></Field></div>
        <label className="mt-5 flex items-center gap-3 rounded-2xl bg-slate-50 p-4 font-black"><input type="checkbox" checked={route.is_public} onChange={(e) => setRoute({ ...route, is_public: e.target.checked })} className="h-5 w-5" /> Mostrar en el landing</label>
        <div className="mt-5 grid gap-2">
          <button
            onClick={() => manageRoute("duplicate")}
            disabled={saving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border px-4 py-3 font-black disabled:opacity-50"
          >
            Duplicar estructura
          </button>

          {route.status !== "completed" && route.status !== "cancelled" && (
            <button
              onClick={() => manageRoute("complete")}
              disabled={saving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-emerald-200 px-4 py-3 font-black text-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 size={17} /> Completar ruta
            </button>
          )}

          {route.status !== "completed" && route.status !== "cancelled" && (
            <button
              onClick={() => manageRoute("cancel")}
              disabled={saving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-amber-200 px-4 py-3 font-black text-amber-700 disabled:opacity-50"
            >
              Cancelar ruta
            </button>
          )}

          {route.status !== "in_progress" && route.status !== "completed" && (
            <button
              onClick={() => manageRoute("delete")}
              disabled={saving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-red-200 px-4 py-3 font-black text-red-700 disabled:opacity-50"
            >
              <Trash2 size={17} /> Eliminar ruta
            </button>
          )}
        </div>
      </section>

      <section className="rounded-[2rem] border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-2xl font-black">Recogidas de clientes</h2><p className="text-slate-500">Cada parada de este apartado corresponde a un cliente.</p><div className="mt-3 inline-flex rounded-2xl bg-slate-100 p-1"><button onClick={() => setStopsView("list")} className={`rounded-xl px-4 py-2 text-sm font-black ${stopsView === "list" ? "bg-white shadow-sm text-blue-700" : "text-slate-500"}`}>Lista</button><button onClick={() => setStopsView("map")} className={`rounded-xl px-4 py-2 text-sm font-black ${stopsView === "map" ? "bg-white shadow-sm text-blue-700" : "text-slate-500"}`}>Mapa</button></div></div><div className="flex flex-wrap items-center gap-3"><button onClick={() => { setEditingManualRequest(null); setManualOpen(true); }} disabled={["completed", "cancelled"].includes(route.status)} className="inline-flex items-center gap-2 rounded-2xl bg-orange-500 px-5 py-3 font-black text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-40"><Plus size={18} /> Parada manual</button><button onClick={openAddRequests} disabled={["completed", "cancelled"].includes(route.status)} className="inline-flex items-center gap-2 rounded-2xl bg-blue-600 px-5 py-3 font-black text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-40"><Plus size={18} /> Solicitudes web</button><button onClick={optimizeOrder} disabled={saving || ["completed", "cancelled"].includes(route.status) || (route.stops?.length || 0) < 3} title="Reordena las paradas por la ruta más corta calculada" className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 font-black text-slate-700 shadow-sm disabled:cursor-not-allowed disabled:opacity-40"><Navigation size={18} /> Optimizar orden</button><div className="rounded-2xl bg-blue-50 px-4 py-3 text-center"><p className="text-2xl font-black text-blue-700">{route.stops?.length || 0}</p><p className="text-xs font-black text-blue-500">paradas</p></div></div></div>
        {stopsView === "map" ? <div className="mt-6"><PickupRouteMap stops={route.stops || []} /></div> : <div className="mt-6 space-y-3">{!route.stops?.length && <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center"><p className="font-black">No hay recogidas de clientes asignadas</p><p className="mt-2 text-sm text-slate-500">El recorrido por ciudades se muestra arriba. Usa Parada manual o Solicitudes web para añadir clientes.</p></div>}{route.stops?.map((stop, index) => { const item = stop.pickup_request; if (!item) return null; const onTheWay = isLuxury && route.status === "in_progress" && !["picked_up", "failed", "skipped"].includes(stop.status); const whatsapp = encodeURIComponent(onTheWay ? `Hola ${item.customer_name}, somos Luxury Travel Point. Vamos en camino para tu recogida ${item.request_code}.` : `Hola ${item.customer_name}, tu recogida ${item.request_code} está programada para ${route.route_date}. Te avisaremos cuando estemos cerca.`); return <article key={stop.id} className="rounded-2xl border border-slate-200 p-4"><div className="flex flex-col gap-4 lg:flex-row lg:items-center"><div className="flex items-center gap-3"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#071d43] text-lg font-black text-white">{index + 1}</div><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-black">{item.customer_name} · {item.city}</h3><SourceBadge source={item.request_source} /><LocationBadge verified={Boolean(item.address_verified)} hasPoint={item.latitude != null && item.longitude != null} /></div><p className="text-sm font-bold text-slate-500">{item.address_line_1}, {item.postal_code} · {item.package_count} paquete(s)</p></div></div><div className="ml-auto flex flex-wrap items-center gap-2"><button onClick={() => moveStop(index, -1)} disabled={index === 0} className="rounded-xl border p-2 disabled:opacity-30"><ArrowUp size={17} /></button><button onClick={() => moveStop(index, 1)} disabled={index === (route.stops?.length || 0) - 1} className="rounded-xl border p-2 disabled:opacity-30"><ArrowDown size={17} /></button><select value={stop.status} onChange={(e) => changeStopStatus(stop.id, e.target.value as PickupRouteStopStatus)} className="rounded-xl border px-3 py-2 font-black">{Object.entries(PICKUP_STOP_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.formatted_address || `${item.address_line_1}, ${item.city}, ${item.region} ${item.postal_code}`)}`} target="_blank" rel="noreferrer" className="rounded-xl border p-2 text-blue-700"><ExternalLink size={17} /></a><a aria-label={onTheWay ? "Avisar que vamos en camino por WhatsApp" : "Avisar por WhatsApp"} href={`https://wa.me/${item.phone.replace(/\D/g, "")}?text=${whatsapp}`} target="_blank" rel="noreferrer" className="rounded-xl bg-emerald-500 p-2 text-white"><MessageCircle size={17} /></a>{item.request_source === "manual" && <button onClick={() => { setEditingManualRequest(item); setManualOpen(true); }} title="Editar parada manual" className="rounded-xl border border-orange-200 p-2 text-orange-600"><Pencil size={17} /></button>}{item.request_source === "manual" ? <button onClick={() => deleteManualStop(item.id)} title="Eliminar parada manual" className="rounded-xl border border-red-200 p-2 text-red-600"><Trash2 size={17} /></button> : <button onClick={() => removeStop(stop.id)} title="Quitar solicitud web de esta ruta" className="rounded-xl border border-red-200 p-2 text-red-600"><Trash2 size={17} /></button>}</div></div></article>; })}</div>}
      </section>
    </div>
    </details>
    {addOpen && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.currentTarget === event.target && !addingRequests) setAddOpen(false); }}>
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[2rem] bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b p-5 sm:p-6"><div><h2 className="text-2xl font-black">Agregar solicitudes a la ruta</h2><p className="mt-1 text-sm font-bold text-slate-500">Las solicitudes de las ciudades actuales aparecen primero. No se muestran las que ya pertenecen a otra ruta.</p></div><button onClick={() => !addingRequests && setAddOpen(false)} className="rounded-xl border p-2 text-slate-500"><X size={20} /></button></div>
        <div className="border-b p-4 sm:p-5"><label className="flex items-center gap-3 rounded-2xl border bg-slate-50 px-4 py-3"><Search size={19} className="text-slate-400" /><input value={requestSearch} onChange={(event) => setRequestSearch(event.target.value)} className="w-full bg-transparent font-bold outline-none" placeholder="Buscar por cliente, código, ciudad o dirección..." /></label></div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          {eligibleLoading ? <div className="py-14 text-center"><Loader2 className="mx-auto animate-spin text-blue-600" /><p className="mt-3 font-bold text-slate-500">Buscando solicitudes disponibles...</p></div> : filteredEligibleRequests.length === 0 ? <div className="rounded-2xl border border-dashed p-10 text-center"><CheckCircle2 className="mx-auto text-emerald-500" /><p className="mt-3 font-black">No hay solicitudes disponibles</p><p className="mt-1 text-sm font-bold text-slate-500">Todas están asignadas, cerradas o no coinciden con la búsqueda.</p></div> : <div className="space-y-3">{filteredEligibleRequests.map((item) => { const selected = selectedRequestIds.includes(item.id); return <label key={item.id} className={`flex cursor-pointer gap-4 rounded-2xl border p-4 transition ${selected ? "border-blue-500 bg-blue-50" : "border-slate-200 hover:border-blue-300"}`}><input type="checkbox" checked={selected} onChange={() => toggleSelectedRequest(item.id)} className="mt-1 h-5 w-5 shrink-0 accent-blue-600" /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="font-black">{item.customer_name}</p><span className="rounded-full bg-slate-100 px-2 py-1 text-[11px] font-black text-slate-600">{item.request_code}</span>{item.compatible_city && <span className="rounded-full bg-emerald-100 px-2 py-1 text-[11px] font-black text-emerald-700">Ciudad de esta ruta</span>}{item.internal_notes?.includes(`ROUTE_ID:${route.id}`) && <span className="rounded-full bg-amber-100 px-2 py-1 text-[11px] font-black text-amber-800">Solicitó esta ruta</span>}</div><p className="mt-1 text-sm font-bold text-slate-600"><MapPin size={14} className="mr-1 inline" />{item.address_line_1}, {item.city}, {item.region} {item.postal_code}</p><p className="mt-1 text-xs font-bold text-slate-500">{item.package_count} paquete(s){item.confirmed_date ? ` · Confirmada para ${item.confirmed_date}` : ""}</p></div></label>; })}</div>}
        </div>
        <div className="flex flex-col-reverse gap-3 border-t bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"><p className="text-sm font-black text-slate-600">{selectedRequestIds.length} seleccionada(s)</p><div className="flex gap-3"><button onClick={() => setAddOpen(false)} disabled={addingRequests} className="rounded-2xl border bg-white px-5 py-3 font-black">Cancelar</button><button onClick={addSelectedRequests} disabled={!selectedRequestIds.length || addingRequests} className="inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-3 font-black text-white disabled:opacity-40">{addingRequests ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />} Agregar a esta ruta</button></div></div>
      </div>
    </div>}
    {store?.id && <ManualPickupStopModal open={manualOpen} storeId={store.id} routeId={route.id} routeDate={route.route_date} editRequest={editingManualRequest} onClose={() => { setManualOpen(false); setEditingManualRequest(null); }} onCreated={async () => { setEditingManualRequest(null); await load(); }} />}
    <details className="rounded-3xl border border-slate-200 bg-white p-5"><summary className="cursor-pointer font-black text-[#071d43]">Crear un cartel para compartir esta ruta</summary><RouteSocialPoster route={route} storeName={store?.name || "Agencia de envíos"} phone={route.driver_phone || store?.whatsapp || null} logoUrl={store?.logo_url || null} /></details>
    <style jsx>{`.input{width:100%;border:1px solid #e2e8f0;border-radius:1rem;padding:.8rem 1rem;font-weight:700;outline:none}.input:focus{border-color:#60a5fa}`}</style>
  </div>;
}

function Metric({ label, value }: { label: string; value: string | number }) { return <div className="rounded-2xl border border-white/10 bg-white/[.07] p-4"><p className="text-xs font-black uppercase tracking-wider text-blue-200">{label}</p><p className="mt-1 text-2xl font-black">{value}</p></div>; }

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-2 block text-sm font-black">{label}</span>{children}</label>; }

function SourceBadge({ source }: { source?: "web" | "manual" }) { return source === "manual" ? <span className="rounded-full bg-orange-100 px-2 py-1 text-[10px] font-black text-orange-700">Manual</span> : <span className="rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-black text-emerald-700">Web</span>; }

function LocationBadge({ verified, hasPoint }: { verified: boolean; hasPoint: boolean }) {
  if (hasPoint && verified) return null;
  return <span className="rounded-full bg-red-100 px-2 py-1 text-[10px] font-black text-red-700" title="Esta parada no tiene un punto confirmado en el mapa">Sin ubicación confirmada</span>;
}

function haversineKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const earthRadius = 6371;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const sinA = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(sinA), Math.sqrt(1 - sinA));
}
