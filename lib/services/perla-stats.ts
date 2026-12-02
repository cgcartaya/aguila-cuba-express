import { unstable_cache } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase-admin";

export type PerlaStats = {
  shipments: number;
  orders: number;
  products: number;
};

/** Redondea hacia abajo a la centena para mostrar "+1.400" sin exagerar. */
function floorToHundred(value: number) {
  return Math.floor(value / 100) * 100;
}

/*
 * Cifras públicas de la landing de Perla, calculadas en servidor con
 * service role (solo conteos agregados, ningún dato de clientes).
 * - Envíos: excluye los que están en papelera.
 * - Pedidos: excluye papelera y cancelados.
 * - Productos: solo activos.
 * Se cachea 1 hora para no consultar la base en cada visita.
 */
export const getPerlaStats = unstable_cache(
  async (): Promise<PerlaStats | null> => {
    try {
      const [shipments, orders, products] = await Promise.all([
        supabaseAdmin.from("shipments").select("id", { count: "exact", head: true }).is("deleted_at", null),
        supabaseAdmin
          .from("orders")
          .select("id", { count: "exact", head: true })
          .is("deleted_at", null)
          .neq("status", "cancelled"),
        supabaseAdmin.from("products").select("id", { count: "exact", head: true }).eq("is_active", true),
      ]);

      if (shipments.error || orders.error || products.error) {
        console.error("Perla stats unavailable", shipments.error || orders.error || products.error);
        return null;
      }

      return {
        shipments: floorToHundred(shipments.count ?? 0),
        orders: floorToHundred(orders.count ?? 0),
        products: floorToHundred(products.count ?? 0),
      };
    } catch (error) {
      console.error("Perla stats unavailable", error);
      return null;
    }
  },
  ["perla-landing-stats"],
  { revalidate: 3600, tags: ["perla-landing-stats"] },
);
