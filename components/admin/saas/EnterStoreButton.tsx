"use client";

import { LogIn } from "lucide-react";

import { useStore } from "@/contexts/StoreContext";
import type { Store } from "@/lib/saas/store-types";
import { logSuperAdminStoreEntry } from "@/lib/admin/super-admin-audit";

/**
 * Abre el admin de una tienda como super admin, sin login.
 * Usa la misma "tienda activa" del selector (StoreContext) y recarga
 * en /admin para que permisos y menú se carguen ya con esa tienda.
 */
export default function EnterStoreButton({
  store,
  variant = "chip",
  className = "",
}: {
  store: Store;
  variant?: "chip" | "block";
  className?: string;
}) {
  const { setCurrentStore } = useStore();

  if (store.is_active === false) return null;

  async function enter() {
    setCurrentStore(store);
    await logSuperAdminStoreEntry(store.id);
    window.location.assign("/admin");
  }

  const base =
    variant === "block"
      ? "flex w-full items-center justify-center gap-2 rounded-lg bg-[#061b3a] p-2 text-sm font-bold text-white hover:bg-[#0b2a57]"
      : "inline-flex items-center gap-1.5 rounded-lg bg-[#061b3a] px-3 py-2 text-xs font-bold text-white hover:bg-[#0b2a57]";

  return (
    <button
      type="button"
      onClick={() => void enter()}
      className={`${base} ${className}`}
      aria-label={`Entrar al admin de ${store.name}`}
    >
      <LogIn size={14} />
      Entrar
    </button>
  );
}
