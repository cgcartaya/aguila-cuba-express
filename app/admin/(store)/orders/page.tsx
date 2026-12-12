"use client";

import { SkeletonCards, SkeletonRows } from "@/components/ui/Skeleton";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ShoppingCart } from "lucide-react";
import { supabase } from "@/lib/supabase";
import LymOrders from "@/components/lym/LymOrders";
import OrdersManager from "@/components/admin/OrdersManager";
import OrderPeriodStats from "@/components/admin/orders/OrderPeriodStats";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";

const ORDERS_SELECT = `
  id,
  order_number,
  source_shipment_id,
  total,
  xpress_market_revision,
  subtotal,
  delivery_fee,
  customer_management_fee,
  platform_fee_amount,
  platform_fixed_fee_amount,
  discount_amount,
  status,
  payment_status,
  payment_method,
  stock_restored,
  checkout_payment_provider,
  address,
  exact_address,
  municipality,
  zone_name,
  state,
  zip_code,
  country,
  notes,
  created_at,
  deleted_at,
  recipient_name,
  recipient_phone,
  recipient_phone_alt,
  store_id,
  customer_id,
  customer_name,
  customer_phone,
  order_items (
    id,
    item_type,
    xpress_fruit_unit_lb,
    product_id,
    combo_id,
    product_name,
    quantity,
    price,
    base_price,
    platform_fee_amount,
    subtotal
  )
`;

// El nombre/email/teléfono del cliente se traían antes con un select
// embebido (`customers (...)`) directo en ORDERS_SELECT — igual que pasó
// con inventory_movements hace unos días, ese embed se resuelve como
// null en vez de fallar con error cuando Postgrest no detecta la
// relación limpiamente, así que las órdenes se veían bien pero con
// "Cliente sin nombre" aunque el cliente sí existiera con su nombre
// real en la tabla `customers`. Mismo arreglo que allá: dos consultas
// planas y se juntan acá en vez de un embed.
async function attachCustomers(orders: any[]) {
  const customerIds = Array.from(
    new Set(orders.map((order) => order.customer_id).filter(Boolean))
  );

  if (customerIds.length === 0) return orders;

  const { data: customers, error } = await supabase
    .from("customers")
    .select("id, name, email, phone, city")
    .in("id", customerIds);

  if (error) {
    console.error("Error cargando clientes de las órdenes:", error);
    return orders;
  }

  const customerById = new Map((customers || []).map((c) => [c.id, c]));

  return orders.map((order) => ({
    ...order,
    customers: order.customer_id ? customerById.get(order.customer_id) || null : null,
  }));
}

// Cargamos por páginas en vez de traer TODAS las órdenes de la
// tienda de una sola vez. Con pocas órdenes no se nota, pero una
// tienda con miles de pedidos históricos podía volver esta pantalla
// lenta o incluso hacerla fallar. El botón "Cargar más" en
// OrdersManager pide la siguiente página bajo demanda.
const PAGE_SIZE = 30;

export default function AdminOrdersPage() {
  const { loading: accessLoading, isSuperAdmin, store: accessStore } =
    useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();

  const activeStore = useMemo(() => {
    if (isSuperAdmin) return selectedStore || accessStore;
    return accessStore;
  }, [accessStore, isSuperAdmin, selectedStore]);

  const [activeOrders, setActiveOrders] = useState<any[]>([]);
  const [deletedOrders, setDeletedOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const [totalActiveCount, setTotalActiveCount] = useState(0);
  const [totalTrashCount, setTotalTrashCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [confirmedCount, setConfirmedCount] = useState(0);
  const [transitoCount, setTransitoCount] = useState(0);
  const [ventasTotal, setVentasTotal] = useState(0);

  useEffect(() => {
    async function loadOrders() {
      if (accessLoading || storeLoading) return;

      if (!activeStore?.id) {
        setActiveOrders([]);
        setDeletedOrders([]);
        setErrorMessage("No se pudo resolver la tienda activa.");
        setLoading(false);
        return;
      }

      if (activeStore.slug === "lym") { setLoading(false); return; }

      setLoading(true);
      setErrorMessage("");

      const storeId = activeStore.id;

      const [
        activeResult,
        deletedResult,
        activeCountResult,
        trashCountResult,
        pendingCountResult,
        confirmedCountResult,
        transitoCountResult,
        totalsResult,
      ] = await Promise.all([
        supabase
          .from("orders")
          .select(ORDERS_SELECT)
          .eq("store_id", storeId)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .range(0, PAGE_SIZE - 1),

        supabase
          .from("orders")
          .select(ORDERS_SELECT)
          .eq("store_id", storeId)
          .not("deleted_at", "is", null)
          .order("deleted_at", { ascending: false })
          .range(0, PAGE_SIZE - 1),

        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("store_id", storeId)
          .is("deleted_at", null),

        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("store_id", storeId)
          .not("deleted_at", "is", null),

        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("store_id", storeId)
          .eq("status", "pending")
          .is("deleted_at", null),

        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("store_id", storeId)
          .eq("status", "confirmed")
          .is("deleted_at", null),

        supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("store_id", storeId)
          .eq("status", "in_transit")
          .is("deleted_at", null),

        // Consulta liviana (solo la columna `total`) para poder sumar
        // las ventas activas sin tener que traer cada orden completa
        // con sus items y datos de cliente.
        supabase
          .from("orders")
          .select("total")
          .eq("store_id", storeId)
          .is("deleted_at", null),
      ]);

      const firstError =
        activeResult.error ||
        deletedResult.error ||
        activeCountResult.error ||
        trashCountResult.error ||
        pendingCountResult.error ||
        confirmedCountResult.error ||
        transitoCountResult.error ||
        totalsResult.error;

      if (firstError) {
        console.error("Error cargando órdenes:", firstError);
        setErrorMessage("Error cargando órdenes.");
        setActiveOrders([]);
        setDeletedOrders([]);
        setLoading(false);
        return;
      }

      setActiveOrders(await attachCustomers(activeResult.data || []));
      setDeletedOrders(await attachCustomers(deletedResult.data || []));
      setTotalActiveCount(activeCountResult.count || 0);
      setTotalTrashCount(trashCountResult.count || 0);
      setPendingCount(pendingCountResult.count || 0);
      setConfirmedCount(confirmedCountResult.count || 0);
      setTransitoCount(transitoCountResult.count || 0);
      setVentasTotal(
        (totalsResult.data || []).reduce(
          (sum, row: any) => sum + Number(row.total || 0),
          0
        )
      );
      setLoading(false);
    }

    loadOrders();
  }, [accessLoading, storeLoading, activeStore?.id]);

  const loadMoreActive = useCallback(async () => {
    if (!activeStore?.id) return;

    setLoadingMore(true);

    const { data, error } = await supabase
      .from("orders")
      .select(ORDERS_SELECT)
      .eq("store_id", activeStore.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .range(activeOrders.length, activeOrders.length + PAGE_SIZE - 1);

    if (error) {
      console.error("Error cargando más órdenes:", error);
      setLoadingMore(false);
      return;
    }

    const merged = await attachCustomers(data || []);
    setActiveOrders((prev) => [...prev, ...merged]);
    setLoadingMore(false);
  }, [activeStore?.id, activeOrders.length]);

  const loadMoreTrash = useCallback(async () => {
    if (!activeStore?.id) return;

    setLoadingMore(true);

    const { data, error } = await supabase
      .from("orders")
      .select(ORDERS_SELECT)
      .eq("store_id", activeStore.id)
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false })
      .range(deletedOrders.length, deletedOrders.length + PAGE_SIZE - 1);

    if (error) {
      console.error("Error cargando más órdenes de la papelera:", error);
      setLoadingMore(false);
      return;
    }

    const merged = await attachCustomers(data || []);
    setDeletedOrders((prev) => [...prev, ...merged]);
    setLoadingMore(false);
  }, [activeStore?.id, deletedOrders.length]);

  if (activeStore?.slug === "lym") return <main className="min-h-screen bg-slate-50 p-4 md:p-6"><div className="mx-auto max-w-7xl"><h1 className="mb-5 text-3xl font-black">Órdenes de LYM</h1><LymOrders storeId={activeStore.id} /></div></main>;

  return (
    <main className="min-h-screen bg-gray-50 p-4 pb-28 text-[#061b3a] md:p-6">
      <div className="mx-auto max-w-7xl">
        <AdminPageHeader
          eyebrow="Ventas"
          icon={ShoppingCart}
          title="Órdenes"
          description={`Pedidos de ${activeStore?.name || "la tienda activa"}.`}
        />

        {errorMessage && (
          <div className="mb-4 rounded-2xl bg-red-50 p-4 text-sm font-bold text-red-600">
            {errorMessage}
          </div>
        )}

        {loading || accessLoading || storeLoading ? (
          <div className="space-y-4">
            <SkeletonCards />
            <SkeletonRows label="Cargando órdenes…" />
          </div>
        ) : (
          <>
            <OrderPeriodStats storeId={activeStore!.id} />
            <OrdersManager
            initialOrders={activeOrders || []}
            initialDeletedOrders={deletedOrders || []}
            storeId={activeStore!.id}
            storeName={activeStore?.name || ""}
            storeSlug={activeStore?.slug || ""}
            totalActiveCount={totalActiveCount}
            totalTrashCount={totalTrashCount}
            pendingCount={pendingCount}
            confirmedCount={confirmedCount}
            transitoCount={transitoCount}
            ventasTotal={ventasTotal}
            hasMoreActive={activeOrders.length < totalActiveCount}
            hasMoreTrash={deletedOrders.length < totalTrashCount}
            loadingMore={loadingMore}
            onLoadMoreActive={loadMoreActive}
            onLoadMoreTrash={loadMoreTrash}
          />
          </>
        )}
      </div>
    </main>
  );
}
