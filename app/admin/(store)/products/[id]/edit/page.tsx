"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2, Save } from "lucide-react";

import ProductImageManager from "@/components/admin/products/ProductImageManager";
import ProductShippingFields from "@/components/admin/products/ProductShippingFields";
import ProductPurchaseRulesEditor from "@/components/admin/products/ProductPurchaseRulesEditor";

import {
  getProductById,
  updateProduct,
} from "@/lib/services/products";

import {
  getAdminActiveCategories,
} from "@/lib/services/settings";

import {
  createPriceTierDraft,
  getProductPriceTiers,
  normalizePriceTierDrafts,
  replaceProductPriceTiers,
  type ProductPriceTierDraft,
} from "@/lib/services/product-pricing";

import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";

import type { Category } from "@/components/admin/settings/types";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

export default function EditProductPage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const productId = params.id as string;
  const requestedReturnTo = searchParams.get("returnTo");
  const returnTo =
    requestedReturnTo?.startsWith("/admin/products")
      ? requestedReturnTo
      : "/admin/products";

  const { loading: accessLoading, isSuperAdmin, store: accessStore } =
    useAdminAccess();

  const { store: selectedStore, loading: storeLoading } = useStore();

  const activeStore = useMemo(() => {
    if (isSuperAdmin) {
      return selectedStore || accessStore;
    }

    return accessStore;
  }, [accessStore, isSuperAdmin, selectedStore]);

  const [categories, setCategories] = useState<Category[]>([]);

  const [form, setForm] = useState({
    name: "",
    category: "",
    description: "",
    price: "",
    compare_at_price: "",
    weight: "",
    weight_unit: "lb" as "g" | "lb" | "kg",
    platform_fee_exempt: false,
    stock: "",
    tag: "",
    is_active: true,
    combo_only: false,
    minimum_order_exempt: null as boolean | null,
    delivery_included: null as boolean | null,
    max_quantity_per_order: "",
  });

  const [priceTiers, setPriceTiers] = useState<ProductPriceTierDraft[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadData() {
      if (accessLoading || storeLoading) return;

      if (!activeStore?.id) {
        setError("No se pudo resolver la tienda activa.");
        setLoading(false);
        return;
      }

      const [
        { data: product, error },
        { data: categoriesData },
        { data: tierData, error: tierError },
      ] = await Promise.all([
        getProductById(productId, activeStore.id),
        getAdminActiveCategories(activeStore.id),
        getProductPriceTiers(productId, activeStore.id),
      ]);

      setCategories(categoriesData || []);

      if (tierError) {
        setError("No se pudieron cargar las reglas de precio del producto.");
        setLoading(false);
        return;
      }

      if (error || !product) {
        setError("No se pudo cargar el producto.");
        setLoading(false);
        return;
      }

      if (product.store_id && product.store_id !== activeStore.id) {
        setError("Este producto no pertenece a la tienda activa.");
        setLoading(false);
        return;
      }

      setForm({
        name: product.name || "",
        category: product.category || "",
        description: product.description || "",
        price: String(product.price || ""),
        compare_at_price: product.compare_at_price ? String(product.compare_at_price) : "",
        weight: product.weight == null ? "" : String(product.weight),
        weight_unit: product.weight_unit || "lb",
        platform_fee_exempt: product.platform_fee_exempt === true,
        stock: activeStore.slug === "lym" ? String(product.stock ?? 0) : String(product.stock || ""),
        tag: product.tag || "",
        is_active: product.is_active ?? true,
        combo_only: product.combo_only ?? false,
        minimum_order_exempt: product.minimum_order_exempt ?? null,
        delivery_included: product.delivery_included ?? null,
        max_quantity_per_order:
          product.max_quantity_per_order == null
            ? ""
            : String(product.max_quantity_per_order),
      });

      setPriceTiers(
        (tierData || []).map((tier) =>
          createPriceTierDraft(
            String(tier.min_quantity),
            String(tier.unit_price)
          )
        )
      );

      setLoading(false);
    }

    if (productId) {
      loadData();
    }
  }, [productId, accessLoading, storeLoading, activeStore?.id]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;

    setForm((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleCategoryChange = (
    e: React.ChangeEvent<HTMLSelectElement>
  ) => {
    setForm((prev) => ({
      ...prev,
      category: e.target.value,
    }));
  };

  const handleActiveChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    setForm((prev) => ({
      ...prev,
      is_active: e.target.checked,
    }));
  };

  const handleSubmit = async () => {
    setError("");

    if (!activeStore?.id) {
      setError("No se pudo resolver la tienda activa.");
      return;
    }

    if (!form.name || !form.category || (!form.combo_only && !form.price) || !form.stock) {
      setError("Completa nombre, categoría, precio y stock.");
      return;
    }

    const price = form.combo_only ? 0 : Number(form.price);
    if (form.weight.trim() && (!Number.isFinite(Number(form.weight)) || Number(form.weight) <= 0)) { setError("El peso debe ser mayor que cero."); return; }
    const stock = Number(form.stock);
    const maxQuantityPerOrder = form.max_quantity_per_order.trim()
      ? Number(form.max_quantity_per_order)
      : null;

    if (Number.isNaN(price) || price < 0) {
      setError("El precio no es válido.");
      return;
    }

    const compareAtPrice = form.combo_only || !form.compare_at_price.trim() ? null : Number(form.compare_at_price);
    if (compareAtPrice !== null && (!Number.isFinite(compareAtPrice) || compareAtPrice <= price)) {
      setError("El precio anterior debe ser mayor que el precio actual (o déjalo vacío).");
      return;
    }

    if (Number.isNaN(stock) || stock < 0) {
      setError("El stock no es válido.");
      return;
    }

    if (
      maxQuantityPerOrder !== null &&
      (!Number.isInteger(maxQuantityPerOrder) ||
        maxQuantityPerOrder < 1)
    ) {
      setError(
        "El máximo por orden debe ser un número entero mayor o igual a 1."
      );
      return;
    }

    const normalizedTiers = normalizePriceTierDrafts(
      form.combo_only ? [] : priceTiers,
      price
    );

    if (normalizedTiers.error) {
      setError(normalizedTiers.error);
      return;
    }

    try {
      setSaving(true);

      const { error } = await updateProduct(
        productId,
        {
          name: form.name,
          category: form.category,
          description: form.description,
          price,
          compare_at_price: compareAtPrice,
          combo_only: form.combo_only,
          // El stock ya no se manda desde esta pantalla — se maneja
          // en Inventario para que cada cambio quede auditado en
          // inventory_movements con motivo y quién lo hizo.
          tag: form.tag,
          is_active: form.is_active,
          weight: form.weight.trim() ? Number(form.weight) : null,
          weight_unit: form.weight_unit,
          platform_fee_exempt: form.platform_fee_exempt,
          minimum_order_exempt: form.minimum_order_exempt,
          delivery_included: form.delivery_included,
          max_quantity_per_order: maxQuantityPerOrder,
        },
        activeStore.id
      );

      if (error) throw error;

      const tierResult = await replaceProductPriceTiers(
        productId,
        activeStore.id,
        normalizedTiers.data
      );

      if (tierResult.error) throw tierResult.error;

      router.push(returnTo);
      router.refresh();
    } catch (err) {
      console.error(err);
      setError("No se pudo actualizar el producto.");
    } finally {
      setSaving(false);
    }
  };

  if (loading || accessLoading || storeLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="flex items-center gap-2 text-gray-600">
          <Loader2 className="animate-spin" size={22} />
          Cargando producto...
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 p-4 pb-[calc(12rem+env(safe-area-inset-bottom))] md:p-6">
      <div className="mx-auto max-w-4xl">
        <Link
          href={returnTo}
          className="mb-6 inline-flex items-center gap-2 text-sm font-bold text-gray-600"
        >
          <ArrowLeft size={18} />
          Volver a productos
        </Link>

        <AdminPageHeader eyebrow="Productos" title="Editar producto" breadcrumbs={[{ label: "Productos", href: returnTo }, { label: "Editar" }]}
          description="Actualiza la información, imágenes y estado del producto." />

        <section className="rounded-3xl bg-white p-5 shadow-sm md:p-6">
          <div className="mb-5">
            <h2 className="text-2xl font-black text-slate-900">
              Información del producto
            </h2>
            <p className="mt-1 text-sm font-semibold text-slate-500">
              Estos datos se mostrarán en la tienda pública.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <Input
              name="name"
              label="Nombre del producto *"
              value={form.name}
              onChange={handleChange}
              placeholder="Ej: Arroz Gallo"
            />

            <CategorySelect
              value={form.category}
              categories={categories}
              onChange={handleCategoryChange}
            />

            {(activeStore?.slug === "alvarez-travel" || form.combo_only) && <label className="col-span-full flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm"><input type="checkbox" className="mt-1 h-5 w-5" checked={form.combo_only} onChange={e=>setForm(current=>({...current,combo_only:e.target.checked}))}/><span><strong>Este producto está solo disponible para combos</strong><span className="mt-1 block text-slate-600">No se mostrará por separado en la tienda ni requiere precio individual. El precio de venta se configura en el combo.</span></span></label>}
            {!form.combo_only && <Input
              name="price"
              label="Precio *"
              type="number"
              value={form.price}
              onChange={handleChange}
              placeholder="0.00"
            />}

            {!form.combo_only && <Input
              name="compare_at_price"
              label="Precio anterior (opcional)"
              type="number"
              value={form.compare_at_price}
              onChange={handleChange}
              placeholder="Ej: 12.99 — se muestra tachado como oferta"
            />}

            <div>
              <Input
                name="stock"
                label="Stock"
                type="number"
                value={form.stock}
                onChange={() => {}}
                disabled
                placeholder="0"
              />
              <p className="mt-1 text-xs font-semibold text-slate-500">
                El stock ya no se edita desde aquí. Ve a{" "}
                <Link href="/admin/inventory" className="underline">
                  Inventario
                </Link>{" "}
                para entradas, ajustes o bajas — así queda un registro de
                cada cambio.
              </p>
            </div>

            <Input
              name="tag"
              label="Etiqueta"
              value={form.tag}
              onChange={handleChange}
              placeholder="Ej: Oferta, Nuevo"
            />

            <div className="md:col-span-2">
              <label className="mb-2 block text-sm font-black text-gray-700">
                Descripción
              </label>

              <textarea
                name="description"
                value={form.description}
                onChange={handleChange}
                rows={4}
                placeholder="Descripción del producto..."
                className="w-full rounded-2xl border px-4 py-3 outline-none focus:border-black"
              />
            </div>

            <ProductShippingFields value={form} onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))} />
            {!form.combo_only && (<ProductPurchaseRulesEditor
              basePrice={form.price}
              maxQuantityPerOrder={form.max_quantity_per_order}
              onMaxQuantityChange={(value) =>
                setForm((prev) => ({
                  ...prev,
                  max_quantity_per_order: value,
                }))
              }
              tiers={priceTiers}
              onTiersChange={setPriceTiers}
            />)}

            <div className="grid gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 md:col-span-2 md:grid-cols-2">
              <RuleOverride label="Mínimo de compra" value={form.minimum_order_exempt} onChange={(value) => setForm((prev) => ({ ...prev, minimum_order_exempt: value }))} trueLabel="Exento" falseLabel="Aplicar mínimo" />
              <RuleOverride label="Entrega" value={form.delivery_included} onChange={(value) => setForm((prev) => ({ ...prev, delivery_included: value }))} trueLabel="Incluida" falseLabel="Cobrar delivery" />
              <p className="text-xs font-semibold text-slate-500 md:col-span-2">En “Heredar categoría”, el producto utiliza la configuración definida en su categoría.</p>
            </div>

            <label className="flex items-center gap-3 rounded-2xl border p-4 md:col-span-2">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={handleActiveChange}
                className="h-5 w-5"
              />

              <div>
                <p className="font-black text-gray-900">
                  Producto activo
                </p>

                <p className="text-sm font-medium text-gray-500">
                  Si está activo, aparecerá en la tienda.
                </p>
              </div>
            </label>
          </div>

          {error && (
            <div className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-600">
              {error}
            </div>
          )}

          <div className="mt-6 grid grid-cols-1 gap-3 sm:flex sm:justify-end">
            <Link
              href={returnTo}
              className="rounded-2xl border px-5 py-3 text-center font-black text-gray-700"
            >
              Cancelar
            </Link>

            <button
              type="button"
              onClick={handleSubmit}
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-black px-5 py-3 font-black text-white disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="animate-spin" size={20} />
                  Guardando...
                </>
              ) : (
                <>
                  <Save size={20} />
                  Guardar cambios
                </>
              )}
            </button>
          </div>
        </section>

        <div className="mt-6">
          {activeStore?.id ? (
            <ProductImageManager
              productId={productId}
              storeId={activeStore.id}
            />
          ) : null}
        </div>
      </div>
    </main>
  );
}

function RuleOverride({ label, value, onChange, trueLabel, falseLabel }: { label: string; value: boolean | null; onChange: (value: boolean | null) => void; trueLabel: string; falseLabel: string }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-black text-gray-700">{label}</span>
      <select value={value === null ? "inherit" : value ? "true" : "false"} onChange={(event) => onChange(event.target.value === "inherit" ? null : event.target.value === "true")} className="w-full rounded-2xl border bg-white px-4 py-3 font-bold outline-none focus:border-black">
        <option value="inherit">Heredar categoría</option>
        <option value="true">{trueLabel}</option>
        <option value="false">{falseLabel}</option>
      </select>
    </label>
  );
}

function Input({
  label,
  name,
  value,
  onChange,
  placeholder,
  type = "text",
  disabled = false,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className="mb-2 block text-sm font-black text-gray-700">
        {label}
      </label>

      <input
        name={name}
        type={type}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        disabled={disabled}
        className={`w-full rounded-2xl border px-4 py-3 outline-none focus:border-black ${
          disabled ? "cursor-not-allowed bg-slate-100 text-slate-500" : ""
        }`}
      />
    </div>
  );
}

function CategorySelect({
  value,
  categories,
  onChange,
}: {
  value: string;
  categories: Category[];
  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
}) {
  return (
    <div>
      <label className="mb-2 block text-sm font-black text-gray-700">
        Categoría *
      </label>

      <select
        name="category"
        value={value}
        onChange={onChange}
        disabled={categories.length === 0}
        className="w-full rounded-2xl border bg-white px-4 py-3 outline-none focus:border-black disabled:bg-gray-100"
      >
        <option value="">
          {categories.length === 0
            ? "No hay categorías activas"
            : "Selecciona una categoría"}
        </option>

        {categories.map((category) => (
          <option key={category.id} value={category.name}>
            {category.name}
          </option>
        ))}
      </select>
    </div>
  );
}
