import { db, saasActor, json } from "@/lib/saas-billing/server";
export const runtime = "nodejs";

// Lecturas del panel Super Admin: pulso en vivo, inteligencia de cobros y feed.
// Todo pasa por saasActor (rol super_admin verificado en el servidor).
export async function GET(request: Request) {
  const actor = await saasActor(request);
  if (!actor)
    return json({ error: "Acceso exclusivo para administradores SaaS." }, 403);

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");

  try {
    if (kind === "pulse") {
      const { data, error } = await db.rpc("saas_live_pulse", { p_actor: actor });
      if (error) throw error;
      return json(data);
    }

    if (kind === "revenue") {
      const months = Math.min(
        24,
        Math.max(3, Number(url.searchParams.get("months")) || 12),
      );
      const { data, error } = await db.rpc("saas_revenue_overview", {
        p_actor: actor,
        p_months: months,
      });
      if (error) throw error;
      return json(data);
    }

    if (kind === "activity") {
      const limit = Math.min(
        100,
        Math.max(1, Number(url.searchParams.get("limit")) || 40),
      );
      const { data, error } = await db
        .from("platform_activity")
        .select("id,store_id,kind,title,amount,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return json(data);
    }

    return json({ error: "Consulta no válida." }, 400);
  } catch (error) {
    console.error("SaaS insights", kind, error);
    return json(
      {
        error:
          "No se pudieron cargar las métricas. Comprueba que la migración saas_live_ops esté aplicada.",
      },
      503,
    );
  }
}
