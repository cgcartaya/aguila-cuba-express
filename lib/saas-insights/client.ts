import { supabase } from "@/lib/supabase";
import type { Activity, LivePulse, RevenueOverview } from "./types";

async function insightsRequest<T>(query: string): Promise<T> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Inicia sesión nuevamente.");
  const response = await fetch(`/api/saas/insights?${query}`, {
    headers: { Authorization: `Bearer ${data.session.access_token}` },
    cache: "no-store",
  });
  if (!response.ok) {
    const error = await response
      .json()
      .catch(() => ({ error: "No se pudo cargar la información." }));
    throw new Error(error.error);
  }
  return response.json() as Promise<T>;
}

export const fetchLivePulse = () => insightsRequest<LivePulse>("kind=pulse");
export const fetchRevenueOverview = (months = 12) =>
  insightsRequest<RevenueOverview>(`kind=revenue&months=${months}`);
export const fetchActivity = (limit = 40) =>
  insightsRequest<Activity[]>(`kind=activity&limit=${limit}`);
