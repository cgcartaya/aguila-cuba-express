"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Building2, Check, ChevronDown, Lock, Search } from "lucide-react";

import { getStores } from "@/lib/services/stores";
import { useStore } from "@/contexts/StoreContext";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { getStoreTheme } from "@/lib/admin/theme";
import { logSuperAdminStoreEntry } from "@/lib/admin/super-admin-audit";

import type { Store } from "@/lib/saas/store-types";

export default function StoreSwitcher({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { store, setCurrentStore } = useStore();
  const { isSuperAdmin, loading, store: accessStore } = useAdminAccess();

  const [stores, setStores] = useState<Store[]>([]);

  useEffect(() => {
    if (!isSuperAdmin) return;

    async function loadStores() {
      const data = await getStores();
      // Solo tiendas activas: las desactivadas no deben aparecer en el selector.
      setStores(data.filter((item) => item.is_active !== false));
    }

    loadStores();
  }, [isSuperAdmin]);

  async function choose(selectedStore: Store) {
    setCurrentStore(selectedStore);
    await logSuperAdminStoreEntry(selectedStore.id);
    window.location.reload();
  }

  if (loading) {
    return null;
  }

  if (!isSuperAdmin) {
    if (!accessStore) return null;

    const theme = getStoreTheme(accessStore);

    return (
      <div
        className="flex items-center gap-3 rounded-2xl border bg-white px-4 py-3 shadow-sm"
        style={{ borderLeftWidth: 3, borderLeftColor: theme.primary }}
      >
        <Lock className="h-5 w-5 text-slate-400" />

        <div className="min-w-0 flex-1 flex flex-col">
          <span className="text-xs text-slate-500">Tienda asignada</span>

          <span className="font-semibold" style={{ color: theme.accentOnWhite }}>
            {accessStore.name}
          </span>
        </div>
      </div>
    );
  }

  return (
    <StorePicker
      compact={compact}
      stores={stores}
      currentId={store?.id || ""}
      currentName={store?.name || ""}
      onChoose={(picked) => void choose(picked)}
    />
  );
}

function StorePicker({
  compact,
  stores,
  currentId,
  currentName,
  onChoose,
}: {
  compact: boolean;
  stores: Store[];
  currentId: string;
  currentName: string;
  onChoose: (store: Store) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const filtered = useMemo(() => {
    const q = normalize(query);
    if (!q) return stores;
    return stores.filter((item) => normalize(`${item.name} ${item.slug}`).includes(q));
  }, [query, stores]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  function toggle() {
    setQuery("");
    setHighlight(0);
    setOpen((value) => !value);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((h) => Math.min(h + 1, Math.max(filtered.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const picked = filtered[highlight];
      if (picked) onChoose(picked);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const trigger = compact ? (
    <button
      type="button"
      onClick={toggle}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-label="Cambiar tienda activa"
      className="flex h-10 min-w-[230px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-left text-xs font-black text-[#061b3a] transition hover:bg-white"
    >
      <Building2 className="h-4 w-4 shrink-0 text-slate-500" />
      <span className="min-w-0 flex-1 truncate">{currentName || "Cambiar tienda..."}</span>
      <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
    </button>
  ) : (
    <button
      type="button"
      onClick={toggle}
      aria-haspopup="listbox"
      aria-expanded={open}
      className="flex w-full items-center gap-3 rounded-2xl border bg-white px-4 py-3 text-left shadow-sm"
    >
      <Building2 className="h-5 w-5 shrink-0 text-slate-600" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-slate-500">Tienda activa</span>
        <span className="truncate font-semibold">{currentName || "Seleccionar tienda"}</span>
      </span>
      <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
    </button>
  );

  return (
    <div ref={rootRef} className="relative">
      {trigger}

      {open && (
        <div className={`absolute z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-2 shadow-xl ${compact ? "right-0" : "left-0"}`}>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setHighlight(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="Buscar tienda..."
              role="combobox"
              aria-controls={listId}
              aria-expanded
              aria-autocomplete="list"
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm outline-none focus:border-blue-300 focus:bg-white"
            />
          </div>

          <ul id={listId} role="listbox" className="mt-2 max-h-72 overflow-y-auto">
            {filtered.map((item, index) => (
              <li key={item.id} role="option" aria-selected={item.id === currentId}>
                <button
                  type="button"
                  onClick={() => onChoose(item)}
                  onMouseEnter={() => setHighlight(index)}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-[#061b3a] ${index === highlight ? "bg-slate-100" : ""}`}
                >
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  {item.id === currentId && <Check className="h-4 w-4 shrink-0 text-blue-700" />}
                </button>
              </li>
            ))}
            {!filtered.length && (
              <li className="px-3 py-4 text-center text-sm text-slate-400">No hay tiendas con ese nombre</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
