"use client";

/* =========================================================
   CATEGORÍAS - ADMIN MULTITIENDA
========================================================= */

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, CheckCircle2, Loader2, Plus, Tag, Trash2 } from "lucide-react";

import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import AdminBackButton from "@/components/admin/ui/AdminBackButton";
import AdminButton from "@/components/admin/ui/AdminButton";
import AdminInput from "@/components/admin/ui/AdminInput";
import BannerImageUploader from "@/components/admin/banners/BannerImageUploader";

import {
  createCategoryForStore,
  countCategoryProducts,
  deleteCategory,
  getCategoriesByStoreId,
  updateCategory,
} from "@/lib/services/settings";

import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";

import type { Category } from "@/components/admin/settings/types";
import { getCategoryIcon } from "@/lib/utils/category-icons";

function createSlug(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
}

function getErrorMessage(error: unknown, fallback: string) {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }

  return fallback;
}

export default function AdminCategoriesPage() {
  const { loading: accessLoading, isSuperAdmin, store: accessStore } =
    useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();

  const activeStore = useMemo(() => {
    if (isSuperAdmin) return selectedStore || accessStore;
    return accessStore;
  }, [accessStore, isSuperAdmin, selectedStore]);

  const [categories, setCategories] = useState<Category[]>([]);

  const [form, setForm] = useState({
    name: "",
    color: "#2563EB",
    sort_order: "0",
    is_active: true,
    minimum_order_exempt: false,
    delivery_included: false,
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [colorDrafts, setColorDrafts] = useState<Record<string, string>>({});
  const [savingColorId, setSavingColorId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const loadCategories = async () => {
    if (accessLoading || storeLoading) return;

    if (!activeStore?.id) {
      setCategories([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const { data, error } = await getCategoriesByStoreId(activeStore.id);

      if (error) {
        console.error("Error cargando categorías:", error);
        setCategories([]);
        setFeedback({
          type: "error",
          message: getErrorMessage(
            error,
            "No se pudieron cargar las categorías."
          ),
        });
        return;
      }

      setCategories(data || []);
      setColorDrafts({});
    } catch (error) {
      console.error("Error inesperado cargando categorías:", error);
      setCategories([]);
      setFeedback({
        type: "error",
        message: getErrorMessage(
          error,
          "Ocurrió un error inesperado al cargar las categorías."
        ),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCategories();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessLoading, storeLoading, activeStore?.id]);

  const handleCreate = async () => {
    const name = form.name.trim();

    if (!name) {
      setFeedback({
        type: "error",
        message: "Escribe el nombre de la categoría.",
      });
      return;
    }

    if (!activeStore?.id) {
      setFeedback({
        type: "error",
        message: "No se encontró la tienda activa.",
      });
      return;
    }

    const slug = createSlug(name);

    if (!slug) {
      setFeedback({
        type: "error",
        message: "El nombre no permite generar un slug válido.",
      });
      return;
    }

    setSaving(true);
    setFeedback(null);

    try {
      const { error } = await createCategoryForStore(activeStore.id, {
        name,
        slug,
        color: form.color,
        icon: getCategoryIcon(name),
        sort_order: Number(form.sort_order || 0),
        is_active: form.is_active,
        minimum_order_exempt: form.minimum_order_exempt,
        delivery_included: form.delivery_included,
      });

      if (error) {
        console.error("Error creando categoría:", error);
        setFeedback({
          type: "error",
          message: getErrorMessage(
            error,
            "No se pudo crear la categoría."
          ),
        });
        return;
      }

      setForm({
        name: "",
        color: "#2563EB",
        sort_order: "0",
        is_active: true,
        minimum_order_exempt: false,
        delivery_included: false,
      });

      setFeedback({
        type: "success",
        message: `La categoría "${name}" se creó correctamente.`,
      });

      await loadCategories();
    } catch (error) {
      console.error("Error inesperado creando categoría:", error);
      setFeedback({
        type: "error",
        message: getErrorMessage(
          error,
          "Ocurrió un error inesperado al crear la categoría."
        ),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (
    id: string,
    field: keyof Category,
    value: string | number | boolean
  ) => {
    if (!activeStore?.id) {
      setFeedback({
        type: "error",
        message: "No se encontró la tienda activa.",
      });
      return;
    }

    setFeedback(null);

    try {
      if (field === "name") {
        const newName = String(value).trim();
        const newSlug = createSlug(newName);

        if (!newName || !newSlug) {
          setFeedback({
            type: "error",
            message: "El nombre de la categoría no puede estar vacío.",
          });
          return;
        }

        const { error } = await updateCategory(
          id,
          {
            name: newName,
            slug: newSlug,
            icon: getCategoryIcon(newName),
          },
          activeStore.id
        );

        if (error) {
          console.error("Error actualizando categoría:", error);
          setFeedback({
            type: "error",
            message: getErrorMessage(
              error,
              "No se pudo actualizar la categoría."
            ),
          });
          await loadCategories();
          return;
        }

        setCategories((prev) =>
          prev.map((category) =>
            category.id === id
              ? {
                  ...category,
                  name: newName,
                  slug: newSlug,
                  icon: getCategoryIcon(newName),
                }
              : category
          )
        );

        setFeedback({
          type: "success",
          message: "Categoría actualizada correctamente.",
        });

        return;
      }

      const { error } = await updateCategory(
        id,
        {
          [field]: value,
        },
        activeStore.id
      );

      if (error) {
        console.error("Error actualizando categoría:", error);
        setFeedback({
          type: "error",
          message: getErrorMessage(
            error,
            "No se pudo actualizar la categoría."
          ),
        });
        await loadCategories();
        return;
      }

      setCategories((prev) =>
        prev.map((category) =>
          category.id === id
            ? {
                ...category,
                [field]: value,
              }
            : category
        )
      );

      setFeedback({
        type: "success",
        message: "Categoría actualizada correctamente.",
      });
    } catch (error) {
      console.error("Error inesperado actualizando categoría:", error);
      setFeedback({
        type: "error",
        message: getErrorMessage(
          error,
          "Ocurrió un error inesperado al actualizar la categoría."
        ),
      });
      await loadCategories();
    }
  };

  const saveCategoryColor = async (id: string) => {
    if (!activeStore?.id || savingColorId) return;
    const value = colorDrafts[id];
    if (!value || !/^#[0-9a-fA-F]{6}$/.test(value)) return;
    setSavingColorId(id);
    setFeedback(null);
    try {
      const { data, error } = await updateCategory(id, { color: value }, activeStore.id);
      if (error || !data) throw error || new Error("No se confirmó el guardado del color.");
      setCategories((prev) => prev.map((category) => category.id === id ? { ...category, color: data.color } : category));
      setColorDrafts((prev) => { const next = { ...prev }; delete next[id]; return next; });
      setFeedback({ type: "success", message: "Color guardado. Actualiza la tienda pública para verlo." });
    } catch (error) {
      setFeedback({ type: "error", message: getErrorMessage(error, "No se pudo guardar el color.") });
    } finally {
      setSavingColorId(null);
    }
  };

  const moveCategory = async (index: number, direction: -1 | 1) => {
    if (!activeStore?.id || reordering) return;
    const target = index + direction;
    if (target < 0 || target >= categories.length) return;
    const previous = categories;
    const reordered = [...categories];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    setReordering(true);
    setFeedback(null);
    // Assign a unique position to every category, avoiding ties in sort_order.
    // Update the moved pair last so a partial failure is visible and reloadable.
    try {
      for (let position = 0; position < reordered.length; position++) {
        const category = reordered[position];
        const { error } = await updateCategory(category.id, { sort_order: position + 1 }, activeStore.id);
        if (error) throw error;
      }
      setCategories(reordered.map((category, position) => ({ ...category, sort_order: position + 1 })));
      setFeedback({ type: "success", message: "Orden de categorías guardado." });
    } catch (error) {
      setCategories(previous);
      setFeedback({ type: "error", message: getErrorMessage(error, "No se pudo guardar el orden. Vuelve a intentarlo.") });
      await loadCategories();
    } finally {
      setReordering(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!activeStore?.id) {
      setFeedback({
        type: "error",
        message: "No se encontró la tienda activa.",
      });
      return;
    }

    if (deletingId) return;
    const category = categories.find((item) => item.id === id);
    setDeletingId(id);
    setFeedback(null);
    if (!category) {
      setFeedback({ type: "error", message: "No se encontró la categoría seleccionada. Recarga la página." });
      setDeletingId(null);
      return;
    }
    const linked = await countCategoryProducts(category.name, activeStore.id);
    if (linked.error) {
      setFeedback({ type: "error", message: "No se pudo comprobar los productos asociados: " + linked.error.message });
      setDeletingId(null);
      return;
    }
    if ((linked.count ?? 0) > 0) {
      setFeedback({ type: "error", message: "La categoría tiene " + linked.count + " producto(s) asociado(s), incluidos inactivos o en papelera. Reasígnalos antes de eliminarla." });
      setDeletingId(null);
      return;
    }
    if (!window.confirm("¿Eliminar la categoría vacía " + (category?.name ?? "") + "?")) {
      setDeletingId(null);
      return;
    }

    try {
      const { data: deletedRows, error } = await deleteCategory(id, activeStore.id);

      if (error) {
        console.error("Error eliminando categoría:", error);
        setFeedback({
          type: "error",
          message: getErrorMessage(
            error,
            "No se pudo eliminar la categoría. Si contiene productos u otras referencias, trasládalos antes de intentar eliminarla."
          ),
        });
        return;
      }

      if (!deletedRows?.length) {
        setFeedback({ type: "error", message: "Supabase no eliminó ninguna fila. Revisa permisos RLS de la tienda." });
        return;
      }
      const verification = await getCategoriesByStoreId(activeStore.id);
      if (verification.error) throw verification.error;
      setCategories(verification.data || []);
      if (verification.data?.some((category) => category.id === id)) {
        setFeedback({ type: "error", message: "La categoría sigue existiendo en Supabase. No se confirmó su eliminación; comprueba permisos y referencias asociadas." });
        return;
      }
      setFeedback({
        type: "success",
        message: "Categoría eliminada y ausencia confirmada en Supabase.",
      });
    } catch (error) {
      console.error("Error inesperado eliminando categoría:", error);
      setFeedback({
        type: "error",
        message: getErrorMessage(
          error,
          "Ocurrió un error inesperado al eliminar la categoría."
        ),
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-[#061b3a]">
      <div className="mx-auto max-w-6xl space-y-6">
        <AdminBackButton href="/admin/settings" label="Volver a ajustes" />

        <AdminPageHeader
          badge="Catálogo"
          title="Categorías"
          description={`Crea y administra categorías de ${
            activeStore?.name || "la tienda activa"
          }.`}
          actionLabel="Ver tienda"
          actionHref={
            activeStore?.slug && activeStore.slug !== "aguila"
              ? `/tienda/${activeStore.slug}`
              : "/tienda"
          }
          icon={Tag}
        />

        {feedback ? (
          <div
            className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm font-bold ${
              feedback.type === "success"
                ? "border-green-200 bg-green-50 text-green-800"
                : "border-red-200 bg-red-50 text-red-700"
            }`}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 className="mt-0.5 shrink-0" size={18} />
            ) : (
              <AlertCircle className="mt-0.5 shrink-0" size={18} />
            )}
            <span>{feedback.message}</span>
          </div>
        ) : null}

        <section className="rounded-3xl bg-white p-5 shadow-sm">
          <h2 className="text-xl font-black">Nueva categoría</h2>

          <div className="mt-5 grid gap-4 md:grid-cols-[1fr_220px_160px_180px]">
            <AdminInput
              label="Nombre"
              value={form.name}
              onChange={(value) =>
                setForm((prev) => ({ ...prev, name: value }))
              }
              placeholder="Ej: Monitores"
            />

            <AdminInput
              label="Color"
              type="color"
              value={form.color}
              onChange={(value) =>
                setForm((prev) => ({ ...prev, color: value }))
              }
            />

            <AdminInput
              label="Orden"
              type="number"
              value={form.sort_order}
              onChange={(value) =>
                setForm((prev) => ({ ...prev, sort_order: value }))
              }
            />

            <label className="flex items-center gap-3 rounded-2xl border bg-slate-50 px-4 py-3 text-sm font-black">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    is_active: event.target.checked,
                  }))
                }
              />
              Activa
            </label>
        

            <label className="flex items-center gap-3 rounded-2xl border bg-amber-50 px-4 py-3 text-sm font-black md:col-span-2">
              <input type="checkbox" checked={form.minimum_order_exempt} onChange={(event) => setForm((prev) => ({ ...prev, minimum_order_exempt: event.target.checked }))} />
              Exenta del mínimo de compra
            </label>

            <label className="flex items-center gap-3 rounded-2xl border bg-emerald-50 px-4 py-3 text-sm font-black md:col-span-2">
              <input type="checkbox" checked={form.delivery_included} onChange={(event) => setForm((prev) => ({ ...prev, delivery_included: event.target.checked }))} />
              Entrega incluida en el precio
            </label>
          </div>

          <p className="mt-3 text-xs font-semibold text-slate-500">
            El slug y el ícono se generan automáticamente desde el nombre.
          </p>

          <div className="mt-5">
            <AdminButton
              onClick={handleCreate}
              disabled={saving || !activeStore?.id || !form.name.trim()}
              icon={saving ? Loader2 : Plus}
            >
              {saving ? "Creando..." : "Crear categoría"}
            </AdminButton>
          </div>
        </section>

        <section className="rounded-3xl bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-xl font-black">Categorías existentes</h2>

          {loading ? (
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-500">
              <Loader2 className="animate-spin" size={18} />
              Cargando categorías...
            </div>
          ) : categories.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 p-5 text-sm font-semibold text-slate-500">
              Esta tienda todavía no tiene categorías.
            </p>
          ) : (
            <div className="space-y-4">
              {categories.map((category, index) => (
                <article
                  key={category.id}
                  className="grid gap-3 rounded-2xl border border-slate-100 p-4 md:grid-cols-[1fr_180px_130px_160px_130px_50px]"
                >
                  <div className="flex items-center gap-2 md:col-span-6">
                    <span className="min-w-8 text-center text-sm font-black text-slate-500">{index + 1}</span>
                    <span className="flex-1 text-sm font-bold">{category.name}</span>
                    <button type="button" aria-label={`Subir ${category.name}`} title="Subir categoría" disabled={reordering || index === 0} onClick={() => void moveCategory(index, -1)} className="rounded-xl border p-2 disabled:opacity-30"><ArrowUp size={18} /></button>
                    <button type="button" aria-label={`Bajar ${category.name}`} title="Bajar categoría" disabled={reordering || index === categories.length - 1} onClick={() => void moveCategory(index, 1)} className="rounded-xl border p-2 disabled:opacity-30"><ArrowDown size={18} /></button>
                  </div>
                  <AdminInput
                    label="Nombre"
                    value={category.name}
                    onChange={(value) =>
                      void handleUpdate(category.id, "name", value)
                    }
                  />

                  <div className="space-y-2">
                  <AdminInput
                    label="Color"
                    type="color"
                    value={colorDrafts[category.id] ?? category.color ?? "#2563EB"}
                    onChange={(value) => setColorDrafts((prev) => ({ ...prev, [category.id]: value }))}
                  />
                  <button type="button" onClick={() => void saveCategoryColor(category.id)}
                    disabled={!colorDrafts[category.id] || colorDrafts[category.id] === category.color || savingColorId !== null}
                    className="self-end rounded-xl bg-slate-900 px-3 py-3 text-xs font-bold text-white disabled:opacity-40">
                    {savingColorId === category.id ? "Guardando..." : "Guardar color"}
                  </button>
                  </div>

                  <AdminInput
                    label="Orden"
                    type="number"
                    value={String(category.sort_order ?? 0)}
                    onChange={(value) =>
                      void handleUpdate(
                        category.id,
                        "sort_order",
                        Number(value || 0)
                      )
                    }
                  />

                  <div>
                    <p className="mb-2 text-xs font-black">Slug automático</p>
                    <div className="rounded-2xl bg-slate-100 px-4 py-3 text-sm font-bold text-slate-500">
                      {category.slug}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      void handleUpdate(
                        category.id,
                        "is_active",
                        !category.is_active
                      )
                    }
                    className={`rounded-2xl px-4 py-3 text-sm font-black ${
                      category.is_active
                        ? "bg-green-50 text-green-700"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {category.is_active ? "Activa" : "Inactiva"}
                  </button>

                  <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-slate-50 p-3 md:col-span-6">
                    {category.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={category.image_url} alt="" className="h-14 w-24 rounded-xl object-cover" />
                    ) : (
                      <span className="flex h-14 w-24 items-center justify-center rounded-xl border border-dashed border-slate-300 text-[11px] font-semibold text-slate-500">Sin foto</span>
                    )}
                    <div className="min-w-0 flex-1 text-xs text-slate-600">
                      <p className="font-bold text-slate-800">Foto de la categoría</p>
                      <p>Para «Categorías que te pueden interesar» (plantilla Supermercado). 600 × 320 px. Sin foto se usa la de un producto de la categoría.</p>
                    </div>
                    <BannerImageUploader
                      storeId={activeStore?.id}
                      label={category.image_url ? "Cambiar foto" : "Subir foto"}
                      onUploaded={(url) => handleUpdate(category.id, "image_url", url)}
                    />
                    {category.image_url && (
                      <button type="button" onClick={() => void handleUpdate(category.id, "image_url", "")} className="rounded-xl border px-3 py-2 text-xs font-bold text-slate-600">
                        Quitar foto
                      </button>
                    )}
                  </div>

                  <div className="grid gap-2 md:col-span-6 md:grid-cols-2">
                    <button type="button" onClick={() => void handleUpdate(category.id, "minimum_order_exempt", !category.minimum_order_exempt)} className={`rounded-2xl px-4 py-3 text-sm font-black ${category.minimum_order_exempt ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-500"}`}>
                      {category.minimum_order_exempt ? "Sin mínimo" : "Aplica mínimo"}
                    </button>
                    <button type="button" onClick={() => void handleUpdate(category.id, "delivery_included", !category.delivery_included)} className={`rounded-2xl px-4 py-3 text-sm font-black ${category.delivery_included ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"}`}>
                      {category.delivery_included ? "Entrega incluida" : "Delivery normal"}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleDelete(category.id)}
                    disabled={deletingId === category.id}
                    aria-label={`Eliminar categoría ${category.name}`}
                    className="flex items-center justify-center rounded-2xl bg-red-50 text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {deletingId === category.id ? (
                      <Loader2 className="animate-spin" size={18} />
                    ) : (
                      <Trash2 size={18} />
                    )}
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
