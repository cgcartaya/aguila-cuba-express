"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Info, Megaphone, TriangleAlert, X } from "lucide-react";

import { supabase } from "@/lib/supabase";

export type Announcement = {
  id: string;
  title: string;
  body: string;
  tone: "info" | "success" | "warning";
  target_store_ids: string[] | null;
  starts_at: string;
  ends_at: string | null;
  active: boolean;
  created_at: string;
};

const TONES = {
  info: { icon: Info, box: "border-blue-200 bg-blue-50 text-blue-900", button: "text-blue-700 hover:bg-blue-100" },
  success: { icon: CheckCircle2, box: "border-emerald-200 bg-emerald-50 text-emerald-900", button: "text-emerald-700 hover:bg-emerald-100" },
  warning: { icon: TriangleAlert, box: "border-amber-200 bg-amber-50 text-amber-900", button: "text-amber-800 hover:bg-amber-100" },
} as const;

export function isAnnouncementLive(item: Announcement, storeId: string, now: number) {
  return (
    item.active &&
    Date.parse(item.starts_at) <= now &&
    (!item.ends_at || Date.parse(item.ends_at) > now) &&
    (!item.target_store_ids || item.target_store_ids.includes(storeId))
  );
}

/** Avisos de Perla para la tienda activa, con "Entendido" para ocultarlos. */
export default function AnnouncementBanner({ storeId }: { storeId: string }) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [userId, setUserId] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      const { data: session } = await supabase.auth.getSession();
      const uid = session.session?.user.id;
      if (!uid) return;
      const [announcements, dismissals] = await Promise.all([
        supabase
          .from("platform_announcements")
          .select("id,title,body,tone,target_store_ids,starts_at,ends_at,active,created_at")
          .eq("active", true)
          .order("starts_at", { ascending: false })
          .limit(20),
        supabase.from("platform_announcement_dismissals").select("announcement_id").eq("user_id", uid),
      ]);
      if (!active || announcements.error) return;
      const hidden = new Set((dismissals.data || []).map((row) => row.announcement_id as string));
      const now = Date.now();
      setUserId(uid);
      setItems(
        ((announcements.data as Announcement[]) || []).filter(
          (item) => !hidden.has(item.id) && isAnnouncementLive(item, storeId, now),
        ),
      );
    })();
    return () => {
      active = false;
    };
  }, [storeId]);

  async function dismiss(id: string) {
    setItems((current) => current.filter((item) => item.id !== id));
    await supabase.from("platform_announcement_dismissals").insert({ announcement_id: id, user_id: userId });
  }

  if (!items.length) return null;

  return (
    <div className="space-y-2 px-4 pt-4 md:px-6">
      {items.map((item) => {
        const tone = TONES[item.tone] || TONES.info;
        const Icon = tone.icon;
        return (
          <section key={item.id} role="status" className={`flex items-start gap-3 rounded-2xl border px-4 py-3 ${tone.box}`}>
            <Icon className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide opacity-70">
                <Megaphone size={12} /> Aviso de Perla Marketplace
              </p>
              <p className="font-black">{item.title}</p>
              <p className="whitespace-pre-line text-sm">{item.body}</p>
            </div>
            <button
              type="button"
              onClick={() => void dismiss(item.id)}
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-black ${tone.button}`}
              aria-label={`Ocultar aviso: ${item.title}`}
            >
              <X size={14} /> Entendido
            </button>
          </section>
        );
      })}
    </div>
  );
}
