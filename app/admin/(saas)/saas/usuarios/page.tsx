"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound, Loader2, Search, UserCheck, UserX, Users } from "lucide-react";

import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import { getRoleLabel } from "@/lib/shipping/permissions";
import { getAllStoreUsers, updateStoreUser, type GlobalStoreUser } from "@/lib/services/store-users";

function temporaryPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const values = crypto.getRandomValues(new Uint32Array(10));
  return `Perla-${Array.from(values, (value) => chars[value % chars.length]).join("")}`;
}

function lastAccess(value: string | null, now: number) {
  if (!value) return "Nunca";
  const days = Math.floor((now - Date.parse(value)) / 86_400_000);
  if (days <= 0) return "Hoy";
  if (days === 1) return "Ayer";
  if (days < 30) return `Hace ${days} días`;
  return new Date(value).toLocaleDateString("es-US", { day: "numeric", month: "short", year: "numeric" });
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export default function SaasUsersPage() {
  const [users, setUsers] = useState<GlobalStoreUser[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [storeFilter, setStoreFilter] = useState("");
  const [stateFilter, setStateFilter] = useState<"all" | "active" | "inactive">("active");
  const [busyId, setBusyId] = useState("");
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    const result = await getAllStoreUsers();
    setError(result.error || "");
    setUsers(result.data);
    setNow(Date.now());
  }, []);

  useEffect(() => {
    let active = true;
    getAllStoreUsers().then((result) => {
      if (!active) return;
      setError(result.error || "");
      setUsers(result.data);
      setNow(Date.now());
    });
    return () => {
      active = false;
    };
  }, []);

  const stores = useMemo(() => {
    const map = new Map<string, string>();
    for (const user of users || []) if (user.store) map.set(user.store.id, user.store.name);
    return [...map].sort((a, b) => a[1].localeCompare(b[1]));
  }, [users]);

  const visible = useMemo(() => {
    const q = normalize(search.trim());
    return (users || []).filter((user) => {
      const active = user.active && user.profile?.active !== false;
      if (stateFilter === "active" && !active) return false;
      if (stateFilter === "inactive" && active) return false;
      if (storeFilter && user.store_id !== storeFilter) return false;
      if (!q) return true;
      return normalize(`${user.profile?.full_name || ""} ${user.profile?.email || ""} ${user.store?.name || ""}`).includes(q);
    });
  }, [users, search, storeFilter, stateFilter]);

  const totals = useMemo(() => {
    const list = users || [];
    const active = list.filter((user) => user.active && user.profile?.active !== false);
    const recent = active.filter((user) => user.last_sign_in_at && now - Date.parse(user.last_sign_in_at) < 7 * 86_400_000);
    return { total: list.length, active: active.length, recent: recent.length };
  }, [users, now]);

  async function toggleActive(user: GlobalStoreUser) {
    const next = !user.active;
    const who = user.profile?.email || "este usuario";
    const ok = confirm(
      next
        ? `¿Reactivar a ${who} en ${user.store?.name || "su tienda"}?`
        : `¿Bloquear a ${who}? No podrá entrar al panel de ${user.store?.name || "su tienda"}.`,
    );
    if (!ok) return;
    setBusyId(user.id);
    const result = await updateStoreUser(user.id, { active: next });
    setBusyId("");
    if (result.error) return alert(result.error);
    await load();
  }

  async function resetPassword(user: GlobalStoreUser) {
    const password = prompt(`Nueva contraseña temporal para ${user.profile?.email || "este usuario"}:`, temporaryPassword());
    if (!password) return;
    setBusyId(user.id);
    const result = await updateStoreUser(user.id, { password });
    setBusyId("");
    if (result.error) return alert(result.error);
    alert(`Contraseña cambiada. Envíasela al usuario: ${password}`);
  }

  return (
    <main className="min-h-screen bg-[#f6f8fc] px-4 py-5 md:px-6 xl:px-8">
      <div className="mx-auto max-w-[1500px] space-y-5">
        <AdminPageHeader
          className="!mb-0"
          eyebrow="Accesos"
          title="Usuarios de todas las tiendas"
          description="Quién puede entrar a cada panel, con qué rol y cuándo entró por última vez."
        />

        <section className="grid gap-3 sm:grid-cols-3">
          {[
            ["Usuarios", totals.total],
            ["Activos", totals.active],
            ["Entraron esta semana", totals.recent],
          ].map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-slate-500">{label}</p>
              <p className="text-2xl font-black text-[#071a3d]">{users ? value : "—"}</p>
            </div>
          ))}
        </section>

        <section className="overflow-hidden rounded-[28px] border border-slate-200/80 bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 lg:flex-row lg:items-center">
            <label className="relative flex-1">
              <span className="sr-only">Buscar usuario</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar por nombre, correo o tienda"
                className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm outline-none focus:border-blue-300 focus:bg-white"
              />
            </label>
            <select
              value={storeFilter}
              onChange={(event) => setStoreFilter(event.target.value)}
              aria-label="Filtrar por tienda"
              className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold"
            >
              <option value="">Todas las tiendas</option>
              {stores.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
            <select
              value={stateFilter}
              onChange={(event) => setStateFilter(event.target.value as typeof stateFilter)}
              aria-label="Filtrar por estado"
              className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold"
            >
              <option value="active">Activos</option>
              <option value="inactive">Bloqueados</option>
              <option value="all">Todos</option>
            </select>
          </div>

          {error && <p role="alert" className="p-4 text-sm font-bold text-rose-700">{error}</p>}

          {!users ? (
            <p role="status" className="flex items-center gap-2 p-8 text-sm font-bold text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando usuarios…
            </p>
          ) : !visible.length ? (
            <p className="flex flex-col items-center gap-2 p-10 text-center text-sm text-slate-400">
              <Users className="h-8 w-8" /> No hay usuarios con esos filtros.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-sm">
                <thead className="bg-slate-50 text-[11px] font-black uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="p-4">Usuario</th>
                    <th>Tienda</th>
                    <th>Rol</th>
                    <th>Último acceso</th>
                    <th>Estado</th>
                    <th className="pr-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.map((user) => {
                    const active = user.active && user.profile?.active !== false;
                    return (
                      <tr key={user.id} className="hover:bg-slate-50/60">
                        <td className="p-4">
                          <p className="font-black text-[#071a3d]">{user.profile?.full_name || "Sin nombre"}</p>
                          <p className="text-xs text-slate-500">{user.profile?.email || user.user_id}</p>
                        </td>
                        <td>
                          <Link href={`/admin/stores/${user.store_id}/users`} className="font-bold text-blue-700 hover:underline">
                            {user.store?.name || "Tienda eliminada"}
                          </Link>
                          {user.store?.is_active === false && <p className="text-xs text-slate-400">Tienda desactivada</p>}
                        </td>
                        <td className="font-semibold text-slate-700">{getRoleLabel(user.role)}</td>
                        <td className="font-semibold text-slate-600">{lastAccess(user.last_sign_in_at, now)}</td>
                        <td>
                          <span className={`rounded-full px-2.5 py-1 text-xs font-black ${active ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                            {active ? "Activo" : "Bloqueado"}
                          </span>
                        </td>
                        <td className="pr-4">
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={busyId === user.id}
                              onClick={() => void resetPassword(user)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <KeyRound size={14} /> Contraseña
                            </button>
                            <button
                              type="button"
                              disabled={busyId === user.id}
                              onClick={() => void toggleActive(user)}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50 ${user.active ? "bg-rose-50 text-rose-700 hover:bg-rose-100" : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"}`}
                            >
                              {user.active ? <UserX size={14} /> : <UserCheck size={14} />}
                              {user.active ? "Bloquear" : "Reactivar"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
