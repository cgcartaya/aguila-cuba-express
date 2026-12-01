import { useEffect, useState, type FormEvent } from "react";
import { getShippingConfiguration } from "@/lib/services/shipping-settings";
import { supabase } from "@/lib/supabase";
import { inputClass, panelClass, primaryClass } from "./provider-ui";

type Assignment = { rate_id: string; base_cost_usd: number | null };
type Change = { assigned: boolean; cost: string };
type RateOption = { id: string; label: string; unit: string; price: string; active: boolean };

const transport = { air: "Aéreo", sea: "Marítimo", express: "Exprés", ground: "Terrestre", other: "Otro" };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

async function loadAssignments(storeId: string, providerId: string) {
  const assignments: Assignment[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabase.from("shipping_provider_rate_assignments")
      .select("rate_id,base_cost_usd").eq("store_id", storeId).eq("provider_id", providerId)
      .order("rate_id").range(from, from + 499).returns<Assignment[]>();
    if (error) throw error;
    assignments.push(...data);
    if (data.length < 500) return assignments;
  }
}

export default function ProviderShippingRates({ storeId, providerId, editable }: {
  storeId: string;
  providerId: string;
  editable: boolean;
}) {
  const [rates, setRates] = useState<RateOption[] | null>(null);
  const [saved, setSaved] = useState<Record<string, Change>>({});
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [search, setSearch] = useState("");
  const [assignedOnly, setAssignedOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const [config, assignments] = await Promise.all([
          getShippingConfiguration(storeId, { includeInactiveRates: true }),
          loadAssignments(storeId, providerId),
        ]);
        if (config.error) throw config.error;
        if (!current) return;

        const services = new Map(config.serviceTypes.map(service => [service.id, service]));
        const destinations = new Map(
          [...config.countries, ...config.provinces, ...config.municipalities, ...config.locations]
            .map(destination => [destination.id, destination.name]),
        );
        const options = config.rates.flatMap(rate => {
          const service = services.get(rate.service_type_id);
          if (!service || service.billing_mode === "percentage") return [];
          const destination = [rate.location_id, rate.municipality_id, rate.province_id, rate.country_id]
            .map(id => destinations.get(id ?? "")).filter(Boolean).join(", ");
          const fixed = service.billing_mode === "fixed";
          const label = [service.name, transport[rate.transport_mode], destination].filter(Boolean).join(" · ");
          return [{
            id: rate.id,
            label,
            unit: fixed ? "por unidad" : "por libra",
            price: fixed ? money.format(rate.fixed_fee) : `${money.format(rate.rate_per_lb)}/lb`,
            active: rate.is_active && service.is_active,
          }];
        });
        setSaved(Object.fromEntries(assignments.map(({ rate_id, base_cost_usd }) =>
          [rate_id, { assigned: true, cost: base_cost_usd == null ? "" : String(base_cost_usd) }],
        )));
        setRates(options.sort((a, b) => a.label.localeCompare(b.label, "es", { numeric: true })));
      } catch {
        if (current) setError("No se pudo cargar el catálogo de tarifas. Vuelve a abrir la ficha para reintentar.");
      }
    }
    void load();
    return () => { current = false; };
  }, [storeId, providerId]);

  function changeRate(id: string, next: Change) {
    setSuccess("");
    setChanges(previous => {
      const updated = { ...previous };
      const before = saved[id];
      if (next.assigned === Boolean(before) && (!next.assigned || next.cost === before?.cost)) {
        delete updated[id];
      } else {
        updated[id] = next;
      }
      return updated;
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !editable) return;
    setError("");
    setSuccess("");
    const payload = Object.entries(changes).map(([rate_id, { assigned, cost }]) => ({
      rate_id,
      assigned,
      base_cost_usd: assigned && cost !== "" ? cost : null,
    }));
    if (payload.some(({ base_cost_usd }) => base_cost_usd !== null
      && !/^(?:\d{1,10}(?:\.\d{1,6})?|\.\d{1,6})$/.test(base_cost_usd))) {
      setError("Introduce costos positivos o cero, con hasta seis decimales, o deja el campo vacío.");
      return;
    }

    setSaving(true);
    try {
      const result = await supabase.rpc("save_shipping_provider_rate_assignments", {
        p_store_id: storeId,
        p_provider_id: providerId,
        p_changes: payload,
      });
      if (result.error) throw result.error;
      setSaved(previous => {
        const updated = { ...previous };
        for (const [id, change] of Object.entries(changes)) {
          if (change.assigned) updated[id] = change;
          else delete updated[id];
        }
        return updated;
      });
      setChanges({});
      setSuccess("Tarifas del proveedor guardadas.");
    } catch {
      setError("No se pudieron guardar las tarifas. Verifica que el proveedor y las tarifas sigan disponibles.");
    } finally {
      setSaving(false);
    }
  }

  const visible = rates?.filter(rate => {
    const assigned = (changes[rate.id] ?? saved[rate.id])?.assigned;
    return (editable && !assignedOnly ? rate.active || Boolean(saved[rate.id]) : assigned)
      && rate.label.toLocaleLowerCase("es").includes(search.trim().toLocaleLowerCase("es"));
  });

  return <form onSubmit={save} className={`${panelClass} space-y-4 p-4 md:p-5`} aria-labelledby="provider-rates-heading">
    <div>
      <h2 id="provider-rates-heading" className="text-lg font-bold">Tarifas de envío del proveedor</h2>
      <p className="mt-1 text-sm text-slate-600">Vincula tarifas de la agencia y registra cuánto te cobra el proveedor en USD. El costo base es opcional.</p>
    </div>
    {!rates && !error && <p role="status" className="text-sm text-slate-600">Cargando tarifas…</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {success && <p role="status" className="text-sm text-green-800">{success}</p>}
    {rates && <>
      <div className="flex flex-wrap items-center gap-3">
        <label className="grid w-full max-w-sm gap-1 text-sm font-medium">Buscar tarifa
          <input type="search" className={inputClass} value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {editable && <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input type="checkbox" className="size-4 accent-blue-700" checked={assignedOnly}
            onChange={event => setAssignedOnly(event.target.checked)} />
          Solo asignadas
        </label>}
      </div>
      <fieldset disabled={saving} className="max-h-[32rem] overflow-y-auto divide-y divide-slate-200 rounded-xl border border-slate-200">
        {visible?.map(rate => {
          const current = changes[rate.id] ?? saved[rate.id] ?? { assigned: false, cost: "" };
          return <div key={rate.id} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-center">
            <div className="min-w-0">
              <label className="flex min-h-8 items-center gap-2 break-words text-sm font-semibold">
                {editable && <input type="checkbox" className="size-4 shrink-0 accent-blue-700" checked={current.assigned}
                  disabled={!rate.active && !current.assigned && !saved[rate.id]}
                  onChange={event => changeRate(rate.id, { ...current, assigned: event.target.checked })} />}
                <span>{rate.label}</span>
              </label>
              <p className="text-xs text-slate-600">Venta: {rate.price}{!rate.active && " · Tarifa inactiva"}</p>
            </div>
            {current.assigned && (editable ? <label className="grid gap-1 text-sm font-medium">
              Costo USD {rate.unit}
              <input type="number" min="0" max="9999999999.999999" step="0.000001" placeholder="Sin configurar"
                aria-label={`Costo USD ${rate.unit}: ${rate.label}`} className={inputClass}
                value={current.cost} onChange={event => changeRate(rate.id, { ...current, cost: event.target.value })} />
            </label> : <p className="text-sm">Costo base: {current.cost === "" ? "Sin configurar" : `${current.cost} USD ${rate.unit}`}</p>)}
          </div>;
        })}
        {!visible?.length && <p className="p-3 text-sm text-slate-600">No hay tarifas que coincidan.</p>}
      </fieldset>
      {editable && <button className={primaryClass} disabled={saving || !Object.keys(changes).length}>
        {saving ? "Guardando…" : "Guardar tarifas del proveedor"}
      </button>}
    </>}
  </form>;
}
