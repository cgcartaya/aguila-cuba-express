"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/**
 * Contadores de pendientes del menú (órdenes, recogidas, reseñas,
 * cotizaciones y trámites) en una sola consulta. Se refresca al volver
 * a la pestaña y cada 60 s, pero solo mientras la pestaña está visible.
 */
export function useAdminNavBadges(storeId?: string | null) {
  const [counts, setCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    let mounted = true;
    if (!storeId) return;

    async function load() {
      if (document.visibilityState === "hidden") return;
      const { data, error } = await supabase.rpc("admin_nav_badges", { p_store: storeId });
      if (!mounted || error || !data || typeof data !== "object") return;
      setCounts(data as Record<string, number>);
    }

    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const interval = window.setInterval(load, 60000);
    return () => {
      mounted = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.clearInterval(interval);
    };
  }, [storeId]);

  return storeId ? counts : {};
}
