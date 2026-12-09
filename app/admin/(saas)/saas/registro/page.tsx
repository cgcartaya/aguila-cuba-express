"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, LogIn, Pencil, Plus, Trash2 } from "lucide-react";

import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import { supabase } from "@/lib/supabase";

type AuditRow = {
  id: number;
  created_at: string;
  actor_email: string | null;
  action: "enter" | "insert" | "update" | "delete";
  store_id: string | null;
  table_name: string | null;
  record_id: string | null;
  changed_columns: string[] | null;
};

const LIMIT = 500;

// Nombres amigables para las tablas más comunes; el resto se muestra tal cual.
const TABLE_LABELS: Record<string, string> = {
  stores: "Ficha de la tienda",
  products: "Productos",
  categories: "Categorías",
  combos: "Combos",
  orders: "Órdenes",
  customers: "Clientes de tienda",
  shipments: "Envíos",
  shipping_trips: "Viajes",
  shipping_rates: "Tarifas de envío",
  shipping_customers: "Clientes de envíos",
  shipping_recipients: "Destinatarios",
  shipping_settings: "Ajustes de envíos",
  luxury_service_folios: "Facturas (folios)",
  folio_auto_charges: "Cargos automáticos",
  store_users: "Usuarios de la tienda",
  store_settings: "Ajustes de la tienda",
  discount_campaigns: "Descuentos",
  menu_items: "Menú: platos",
  menu_categories: "Menú: categorías",
  reservations: "Reservas",
  pickup_requests: "Recogidas",
  inventory_movements: "Movimientos de inventario",
  banners: "Banners",
  delivery_zones: "Zonas de entrega",
};

const ACTIONS = {
  enter: { label: "Entró a la tienda", icon: LogIn, tone: "bg-blue-50 text-blue-700" },
  insert: { label: "Creó", icon: Plus, tone: "bg-emerald-50 text-emerald-700" },
  update: { label: "Editó", icon: Pencil, tone: "bg-amber-50 text-amber-700" },
  delete: { label: "Borró", icon: Trash2, tone: "bg-rose-50 text-rose-700" },
} as const;

function when(value: string) {
  return new Date(value).toLocaleString("es-US", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function SuperAdminAuditPage() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [stores, setStores] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState("");
  const [storeFilter, setStoreFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");

  useEffect(() => {
    let active = true;
    let query = supabase
      .from("super_admin_audit")
      .select("id,created_at,actor_email,action,store_id,table_name,record_id,changed_columns")
      .order("created_at", { ascending: false })
      .limit(LIMIT);
    if (storeFilter) query = query.eq("store_id", storeFilter);
    if (actionFilter) query = query.eq("action", actionFilter);

    Promise.all([query, supabase.from("stores").select("id,name").order("name")]).then(([audit, storeList]) => {
      if (!active) return;
      if (audit.error) setError(audit.error.message);
      setRows((audit.data as AuditRow[]) || []);
      setStores(new Map((storeList.data || []).map((store) => [store.id as string, store.name as string])));
    });
    return () => {
      active = false;
    };
  }, [storeFilter, actionFilter]);

  const storeOptions = useMemo(() => [...stores].sort((a, b) => a[1].localeCompare(b[1])), [stores]);

  return (
    <main className="min-h-screen bg-[#f6f8fc] px-4 py-5 md:px-6 xl:px-8">
      <div className="mx-auto max-w-[1200px] space-y-5">
        <AdminPageHeader
          className="!mb-0"
          eyebrow="Auditoría"
          title="Registro de acciones"
          description="A qué tiendas entraste como super admin y qué creaste, editaste o borraste dentro de ellas."
        />

        <section className="overflow-hidden rounded-[28px] border border-slate-200/80 bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row">
            <select
              value={storeFilter}
              onChange={(event) => {
                setRows(null);
                setStoreFilter(event.target.value);
              }}
              aria-label="Filtrar por tienda"
              className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold"
            >
              <option value="">Todas las tiendas</option>
              {storeOptions.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
            <select
              value={actionFilter}
              onChange={(event) => {
                setRows(null);
                setActionFilter(event.target.value);
              }}
              aria-label="Filtrar por acción"
              className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold"
            >
              <option value="">Todas las acciones</option>
              <option value="enter">Entradas</option>
              <option value="insert">Creaciones</option>
              <option value="update">Ediciones</option>
              <option value="delete">Borrados</option>
            </select>
          </div>

          {error && <p role="alert" className="p-4 text-sm font-bold text-rose-700">{error}</p>}

          {!rows ? (
            <p role="status" className="flex items-center gap-2 p-8 text-sm font-bold text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando registro…
            </p>
          ) : !rows.length ? (
            <p className="p-10 text-center text-sm text-slate-400">Todavía no hay acciones registradas con esos filtros.</p>
          ) : (
            <ol className="divide-y divide-slate-100">
              {rows.map((row) => {
                const meta = ACTIONS[row.action];
                const Icon = meta.icon;
                const table = row.table_name ? TABLE_LABELS[row.table_name] || row.table_name : "";
                return (
                  <li key={row.id} className="flex items-start gap-3 px-4 py-3">
                    <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${meta.tone}`}>
                      <Icon size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[#071a3d]">
                        {meta.label}
                        {table && <> · {table}</>}
                        <span className="font-semibold text-slate-500"> en {row.store_id ? stores.get(row.store_id) || "tienda eliminada" : "sin tienda"}</span>
                      </p>
                      {(row.changed_columns?.length || row.record_id) && (
                        <p className="truncate text-xs text-slate-500">
                          {row.changed_columns?.length ? `Campos: ${row.changed_columns.join(", ")}` : ""}
                          {row.changed_columns?.length && row.record_id ? " · " : ""}
                          {row.record_id ? `Registro ${row.record_id}` : ""}
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-right text-xs text-slate-500">
                      <p className="font-bold text-slate-700">{when(row.created_at)}</p>
                      <p>{row.actor_email}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {rows && rows.length === LIMIT && (
            <p className="border-t border-slate-100 p-3 text-center text-xs text-slate-400">Se muestran las últimas {LIMIT} acciones. Filtra por tienda para ver más atrás.</p>
          )}
        </section>
      </div>
    </main>
  );
}
