"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays, PlaneLanding, PlaneTakeoff } from "lucide-react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import { easternToday } from "@/components/admin/shipping/LuxuryFolioControls";
import { folioPaymentDate, serviceDateLabels } from "@/lib/luxury/folio-document";
import { luxuryFolioServices, type LuxuryFolioService } from "@/lib/luxury/folio-services";
import { supabase } from "@/lib/supabase";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

type AgendaRow = {
  day: string; event: "start" | "end"; folioId: string; folio: number; customer: string; phone: string | null;
  kind: string; description: string; startOn: string | null; endOn: string | null;
  details: Record<string, string>; provider: string | null;
};

const panel = "rounded-2xl border border-slate-200 bg-white p-4 sm:p-5";
const field = "mt-1 block min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2";
const detailKeys = ["Tipo de viaje", "Pasajeros", "Huéspedes", "Aerolínea", "Itinerario", "Localizador", "Equipaje", "Hotel", "Crucero", "Paquete", "Número de reserva", "Confirmación"];

function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export default function FolioServiceAgendaPage() {
  return <BillingGate unavailable="La agenda de servicios no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <Agenda key={agency.id} storeId={agency.id} />}
  </BillingGate>;
}

/** Quién viaja, entra al hotel o recoge el auto cada día, según las fechas de los folios. */
function Agenda({ storeId }: { storeId: string }) {
  const today = easternToday();
  const [from, setFrom] = useState(today);
  const [until, setUntil] = useState(addDays(today, 7));
  const [kind, setKind] = useState("");
  const [event, setEvent] = useState<"" | "start" | "end">("");
  const [rows, setRows] = useState<AgendaRow[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.rpc("get_folio_service_agenda", { p_store: storeId, p_from: from, p_until: until }))
      .then(({ data, error: cause }) => {
        if (!active) return;
        setRows(cause ? [] : (data ?? []) as AgendaRow[]);
        setError(cause?.message ?? "");
      });
    return () => { active = false; };
  }, [storeId, from, until]);

  const visible = useMemo(() => (rows ?? []).filter(row => (!kind || row.kind === kind) && (!event || row.event === event)), [rows, kind, event]);
  const days = useMemo(() => {
    const grouped = new Map<string, AgendaRow[]>();
    for (const row of visible) grouped.set(row.day, [...(grouped.get(row.day) ?? []), row]);
    return [...grouped.entries()];
  }, [visible]);

  return <main className="mx-auto max-w-6xl space-y-5 p-4 md:p-6">
    <AdminPageHeader className="!mb-0" eyebrow="Facturación" title="Agenda de servicios"
      description="Vuelos, hoteles, autos, cruceros y viajes en grupo por fecha de inicio y de fin. Las fechas salen de cada folio." />
    <form className={panel + " flex flex-wrap items-end gap-3"} onSubmit={event => event.preventDefault()}>
      <label className="text-sm font-bold">Desde
        <input className={field} type="date" value={from} max={until} onChange={event => event.target.value && setFrom(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Hasta
        <input className={field} type="date" value={until} min={from} onChange={event => event.target.value && setUntil(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Servicio
        <select className={field} value={kind} onChange={event => setKind(event.target.value)}>
          <option value="">Todos</option>
          {(["flight_cuba", "flight_international", "flight_domestic", "hotel", "hotel_cuba", "car_rental", "cruise", "group_travel"] as LuxuryFolioService[])
            .map(value => <option key={value} value={value}>{luxuryFolioServices[value].label}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Movimiento
        <select className={field} value={event} onChange={event => setEvent(event.target.value as "" | "start" | "end")}>
          <option value="">Inicio y fin</option><option value="start">Solo inicio (ida, entrada…)</option><option value="end">Solo fin (regreso, salida…)</option>
        </select>
      </label>
      <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3 font-bold" onClick={() => { setFrom(today); setUntil(today); }}>Solo hoy</button>
    </form>
    {error && <p role="alert" className="font-bold text-red-700">{error}</p>}
    {rows === null ? <p role="status">Cargando agenda…</p> : !days.length ? <p className={panel + " text-slate-600"}>
      No hay servicios con fecha en este rango. Los folios anteriores sin fecha de inicio no aparecen: edítalos para agregarla.
    </p> : days.map(([day, items]) => <section key={day} className={panel}>
      <h2 className="flex items-center gap-2 text-lg font-black text-[#061b3a]"><CalendarDays size={18} aria-hidden="true" />{folioPaymentDate(day)}
        <span className="text-sm font-bold text-slate-500">· {items.length} {items.length === 1 ? "servicio" : "servicios"}</span></h2>
      <ul className="mt-3 divide-y divide-slate-100">
        {items.map((row, index) => {
          const [startLabel, endLabel] = serviceDateLabels(row.kind);
          const label = luxuryFolioServices[row.kind as LuxuryFolioService]?.label ?? row.kind;
          const details = detailKeys.filter(key => row.details[key]).map(key => `${key} · ${row.details[key]}`);
          return <li key={index} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 font-black text-slate-900">
                {row.event === "start" ? <PlaneTakeoff size={16} className="text-emerald-700" aria-hidden="true" />
                  : <PlaneLanding size={16} className="text-blue-700" aria-hidden="true" />}
                {row.event === "start" ? startLabel : endLabel} · {label} · {row.customer}
              </p>
              <p className="text-sm text-slate-600">{[row.phone && `Tel. ${row.phone}`, row.provider, ...details].filter(Boolean).join(" · ")}</p>
              <p className="text-xs text-slate-500">{startLabel} {row.startOn ? folioPaymentDate(row.startOn) : "—"}{row.endOn ? ` · ${endLabel} ${folioPaymentDate(row.endOn)}` : ""}</p>
            </div>
            <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-sm font-black tabular-nums text-slate-700">Folio {String(row.folio).padStart(6, "0")}</span>
          </li>;
        })}
      </ul>
    </section>)}
  </main>;
}
