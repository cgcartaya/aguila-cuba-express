"use client"

import { useEffect, useMemo, useState } from "react"
import ParentStoreCard from "@/components/admin/saas/ParentStoreCard"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { supabase } from "@/lib/supabase"
import { getPlatformOrderFixedFee } from "@/lib/config/features"
import ShippingBillingSettings from "@/components/admin/saas/ShippingBillingSettings"
import BillingModuleSettings from "@/components/admin/saas/BillingModuleSettings"
import PhoneCountryField from "@/components/checkout/PhoneCountryField"
import { STOREFRONT_TEMPLATES, type StorefrontTemplateId } from "@/lib/storefront/templates"
import {
  ArrowLeft,
  BarChart3,
  CalendarDays,
  Check,
  ChevronRight,
  CircleDollarSign,
  CreditCard,
  ExternalLink,
  FileText,
  Globe2,
  ImageIcon,
  Info,
  Layers3,
  Loader2,
  Package,
  Palette,
  Save,
  Search,
  Share2,
  ShoppingBag,
  Store,
  Truck,
  Upload,
  UserRound,
  Users,
  UtensilsCrossed,
} from "lucide-react"
import {
  getStoreById,
  updateStore,
  uploadStoreFavicon,
  uploadStoreLogo,
  uploadStoreOgImage,
  uploadStorefrontOgImage,
  uploadStoreOrderOgImage,
  uploadStoreTrackingOgImage,
} from "@/lib/services/stores"
import {
  getPlatformFeeSettlementHistory,
  type PlatformFeeSettlement,
} from "@/lib/services/platform-fee-settlements"
import {
  getEconomyModuleStatus,
  setEconomyModuleStatus,
} from "@/lib/services/economy"
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

async function loadStoreOrderFixedFee(storeId: string): Promise<number | null> {
  const { data } = await supabase.auth.getSession()
  const response = await fetch(
    `/api/saas/subscriptions?order-fixed-fee=${encodeURIComponent(storeId)}`,
    { headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` } }
  )
  if (!response.ok) throw new Error("No se pudo cargar la comisión fija.")
  const result: { platform_order_fixed_fee: number | null } = await response.json()
  return result.platform_order_fixed_fee
}

type SectionKey = "general" | "modules" | "domains" | "brand" | "billing" | "client"

type StoreForm = {
  name: string
  slug: string
  subdomain: string
  domain: string
  logo_url: string
  favicon_url: string
  meta_title: string
  meta_description: string
  og_image_url: string
  store_og_image_url: string
  order_og_image_url: string
  tracking_og_image_url: string
  primary_color: string
  secondary_color: string
  plan: string
  monthly_price: number
  platform_fee_enabled: boolean
  platform_fee_percent: string
  platform_order_fixed_fee: string
  is_active: boolean
  has_landing: boolean
  module_store_enabled: boolean
  storefront_language_selector: boolean
  storefront_combos_by_province: boolean
  storefront_fresh_products_notice: boolean
  storefront_order_request_mode: boolean
  storefront_template: StorefrontTemplateId
  checkout_local_delivery_choice: boolean
  checkout_boxes_and_combos: boolean
  checkout_square_card_surcharge: boolean
  checkout_fresh_express: boolean
  module_shipping_enabled: boolean
  module_pickups_enabled: boolean
  module_menu_enabled: boolean
  module_lockers_enabled: boolean
  locker_receiving_address: string
  locker_whatsapp: string
  module_procedures_enabled: boolean
  procedures_public_enabled: boolean
  module_reservas_enabled: boolean
  module_economy_enabled: boolean
  module_billing_enabled: boolean
  module_analytics_enabled: boolean
  module_marketing_enabled: boolean
  last_payment_date: string
  next_payment_date: string
  payment_status: string
  notes: string
  client_name: string
  client_phone: string
  client_email: string
}

const EMPTY_FORM: StoreForm = {
  name: "",
  slug: "",
  subdomain: "",
  domain: "",
  logo_url: "",
  favicon_url: "",
  meta_title: "",
  meta_description: "",
  og_image_url: "",
  store_og_image_url: "",
  order_og_image_url: "",
  tracking_og_image_url: "",
  primary_color: "#0B1F4D",
  secondary_color: "#DC2626",
  plan: "basic",
  monthly_price: 20,
  platform_fee_enabled: false,
  platform_fee_percent: "0",
  platform_order_fixed_fee: "0.30",
  is_active: true,
  has_landing: false,
  module_store_enabled: true,
  storefront_language_selector: false,
  storefront_combos_by_province: false,
  storefront_fresh_products_notice: false,
  storefront_order_request_mode: false,
  storefront_template: "clasica",
  checkout_local_delivery_choice: false,
  checkout_boxes_and_combos: false,
  checkout_square_card_surcharge: true,
  checkout_fresh_express: false,
  module_shipping_enabled: false,
  module_pickups_enabled: false,
  module_menu_enabled: false,
  module_lockers_enabled: false,
  locker_receiving_address: "",
  locker_whatsapp: "",
  module_procedures_enabled: false,
  procedures_public_enabled: false,
  module_reservas_enabled: false,
  module_economy_enabled: false,
  module_billing_enabled: false,
  module_analytics_enabled: false,
  module_marketing_enabled: false,
  last_payment_date: "",
  next_payment_date: "",
  payment_status: "pending",
  notes: "",
  client_name: "",
  client_phone: "",
  client_email: "",
}

const sections: Array<{
  id: SectionKey
  label: string
  description: string
  icon: typeof Info
}> = [
  { id: "general", label: "Información general", description: "Datos básicos y estado", icon: Info },
  { id: "modules", label: "Módulos contratados", description: "Activa y configura módulos", icon: Layers3 },
  { id: "domains", label: "Dominios y URLs", description: "Web, subdominio y landing", icon: Globe2 },
  { id: "brand", label: "Marca y SEO", description: "Logo, colores y compartir", icon: Palette },
  { id: "billing", label: "Billing y suscripción", description: "Plan, comisión y pagos", icon: CreditCard },
  { id: "client", label: "Cliente y notas", description: "Contacto y seguimiento", icon: Users },
]

function sanitizeSlug(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
}

function Toggle({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-all duration-200 focus:outline-none focus:ring-4 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:opacity-60 ${
        checked ? "bg-emerald-500 shadow-[0_6px_18px_rgba(16,185,129,0.25)]" : "bg-slate-200"
      }`}
    >
      <span
        className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-all duration-200 ${
          checked ? "left-6" : "left-1"
        }`}
      />
    </button>
  )
}

function ModuleCard({
  icon: Icon,
  iconClass,
  title,
  description,
  helper,
  checked,
  onChange,
  badge,
}: {
  icon: typeof Store
  iconClass: string
  title: string
  description: string
  helper: string
  checked: boolean
  onChange: (value: boolean) => void
  badge?: string
}) {
  return (
    <div
      className={`group rounded-2xl border bg-white p-4 transition-all md:p-5 ${
        checked
          ? "border-indigo-200 shadow-[0_8px_28px_rgba(30,64,175,0.07)]"
          : "border-slate-200 hover:border-slate-300 hover:shadow-sm"
      }`}
    >
      <div className="flex items-start gap-4">
        <div className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${iconClass}`}>
          <Icon className="h-5 w-5" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-black text-slate-900">{title}</h3>
            {badge ? (
              <span className="rounded-full bg-indigo-50 px-2 py-1 text-[10px] font-black uppercase tracking-wide text-indigo-600">
                {badge}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-medium leading-5 text-slate-500">{description}</p>
          <p className="mt-1 text-xs font-semibold text-indigo-500/90">{helper}</p>
        </div>

        <div className="flex shrink-0 items-center gap-3 pt-1">
          <span className={`hidden text-sm font-bold sm:block ${checked ? "text-emerald-600" : "text-slate-400"}`}>
            {checked ? "Activo" : "Inactivo"}
          </span>
          <Toggle checked={checked} onChange={onChange} label={`${checked ? "Desactivar" : "Activar"} ${title}`} />
        </div>
      </div>
    </div>
  )
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <label className="mb-2 block text-sm font-black text-slate-700">{children}</label>
}

function SocialImageCard({
  title,
  description,
  previewUrl,
  selectedFile,
  onSelect,
}: {
  title: string
  description: string
  previewUrl: string
  selectedFile: File | null
  onSelect: (file: File | null) => void
}) {
  return (
    <div className="rounded-2xl border border-slate-200 p-5">
      <div className="flex items-center gap-3">
        <Share2 className="h-5 w-5 shrink-0 text-indigo-600" />
        <div>
          <p className="font-black text-slate-900">{title}</p>
          <p className="mt-0.5 text-xs font-semibold leading-5 text-slate-400">{description}</p>
        </div>
      </div>
      <div className="mt-4 aspect-[1.91/1] overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200">
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt={`Vista previa: ${title}`} className="h-full w-full object-cover" />
        ) : (
          <div className="grid h-full place-items-center"><ImageIcon className="h-8 w-8 text-slate-300" /></div>
        )}
      </div>
      <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-black text-white transition hover:bg-slate-800">
        <Upload className="h-4 w-4" /> Subir imagen
        <input type="file" accept="image/*" className="hidden" onChange={(e) => onSelect(e.target.files?.[0] || null)} />
      </label>
      {selectedFile ? <p className="mt-2 truncate text-xs font-bold text-emerald-600">Seleccionada: {selectedFile.name}</p> : null}
      <p className="mt-3 text-xs font-semibold text-slate-400">Recomendado: 1200 × 630 px.</p>
    </div>
  )
}

const inputClass =
  "w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-800 outline-none transition placeholder:text-slate-300 focus:border-indigo-300 focus:ring-4 focus:ring-indigo-50"

export default function EditStorePage() {
  const router = useRouter()
  const params = useParams()
  const storeId = params.id as string

  const [activeSection, setActiveSection] = useState<SectionKey>("modules")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [form, setForm] = useState<StoreForm>(EMPTY_FORM)

  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [faviconFile, setFaviconFile] = useState<File | null>(null)
  const [ogImageFile, setOgImageFile] = useState<File | null>(null)
  const [storeOgImageFile, setStoreOgImageFile] = useState<File | null>(null)
  const [orderOgImageFile, setOrderOgImageFile] = useState<File | null>(null)
  const [trackingOgImageFile, setTrackingOgImageFile] = useState<File | null>(null)

  const [settlementHistory, setSettlementHistory] = useState<PlatformFeeSettlement[]>([])

  useEffect(() => {
    let cancelled = false
    setSettlementHistory([])
    setActiveSection(new URLSearchParams(window.location.search).get("section") === "billing" ? "billing" : "modules")
    async function loadStore() {
      setLoading(true)

      const [store, economy, fixedFee] = await Promise.all([
        getStoreById(storeId),
        getEconomyModuleStatus(storeId),
        loadStoreOrderFixedFee(storeId),
      ])

      if (cancelled) return
      if (!store) {
        alert("No se encontró la tienda")
        router.push("/admin/stores")
        return
      }

      setForm({
        name: store.name || "",
        slug: store.slug || "",
        subdomain: store.subdomain || store.slug || "",
        domain: store.domain || "",
        logo_url: store.logo_url || "",
        favicon_url: store.favicon_url || "",
        meta_title: store.meta_title || "",
        meta_description: store.meta_description || "",
        og_image_url: store.og_image_url || "",
        store_og_image_url: store.store_og_image_url || "",
        order_og_image_url: store.order_og_image_url || "",
        tracking_og_image_url: store.tracking_og_image_url || "",
        primary_color: store.primary_color || "#0B1F4D",
        secondary_color: store.secondary_color || "#DC2626",
        plan: store.plan || "basic",
        monthly_price: Number(store.monthly_price ?? 0),
        platform_fee_enabled: Boolean(store.platform_fee_enabled),
        platform_fee_percent: String(store.platform_fee_percent ?? "0"),
        platform_order_fixed_fee: getPlatformOrderFixedFee(store.slug, fixedFee).toFixed(2),
        is_active: Boolean(store.is_active),
        has_landing: Boolean(store.has_landing),
        module_store_enabled: store.module_store_enabled !== false,
        storefront_language_selector: Boolean(store.storefront_language_selector),
        storefront_combos_by_province: Boolean(store.storefront_combos_by_province),
        storefront_fresh_products_notice: Boolean(store.storefront_fresh_products_notice),
        storefront_order_request_mode: Boolean(store.storefront_order_request_mode),
        storefront_template: store.storefront_template === "supermercado" ? "supermercado" : "clasica",
        checkout_local_delivery_choice: Boolean(store.checkout_local_delivery_choice),
        checkout_boxes_and_combos: Boolean(store.checkout_boxes_and_combos),
        checkout_square_card_surcharge: store.checkout_square_card_surcharge !== false,
        checkout_fresh_express: Boolean(store.checkout_fresh_express),
        module_shipping_enabled: Boolean(store.module_shipping_enabled),
        module_pickups_enabled: Boolean(store.module_pickups_enabled),
        module_menu_enabled: Boolean(store.module_menu_enabled),
        module_lockers_enabled: Boolean(store.module_lockers_enabled),
        locker_receiving_address: store.locker_receiving_address || "",
        locker_whatsapp: store.locker_whatsapp || "",
        module_procedures_enabled: Boolean(store.module_procedures_enabled),
        procedures_public_enabled: Boolean(store.procedures_public_enabled),
        module_reservas_enabled: Boolean(store.module_reservas_enabled),
        module_economy_enabled: Boolean(economy?.module_economy_enabled),
        module_billing_enabled: Boolean(store.module_billing_enabled),
        module_analytics_enabled: Boolean(store.module_analytics_enabled),
        module_marketing_enabled: Boolean(store.module_marketing_enabled),
        last_payment_date: store.last_payment_date || "",
        next_payment_date: store.next_payment_date || "",
        payment_status: store.payment_status || "pending",
        notes: store.notes || "",
        client_name: store.client_name || "",
        client_phone: store.client_phone || "",
        client_email: store.client_email || "",
      })

      setLoading(false)

      const history = await getPlatformFeeSettlementHistory(storeId)
      if (!cancelled) setSettlementHistory(history)
    }

    void loadStore().catch((error: unknown) => {
      if (cancelled) return
      console.error("Error cargando ajustes de tienda:", error)
      alert("No se pudieron cargar los ajustes de la tienda.")
      router.push("/admin/stores")
    })
    return () => { cancelled = true }
  }, [router, storeId])

  const ogPreviewUrl = form.og_image_url
  const storeOgPreviewUrl = form.store_og_image_url
  const orderOgPreviewUrl = form.order_og_image_url
  const trackingOgPreviewUrl = form.tracking_og_image_url

  const publicUrl = useMemo(() => {
    if (form.domain.trim()) {
      return `https://${form.domain.replace(/^https?:\/\//, "").replace(/^www\./, "")}`
    }
    return `https://${form.subdomain || form.slug || "mi-tienda"}.perlamarketplace.com`
  }, [form.domain, form.slug, form.subdomain])

  const seoTitle = form.meta_title.trim() || `${form.name || "Mi tienda"} | Perla Marketplace`
  const seoDescription =
    form.meta_description.trim() || `Descubre productos, ofertas y novedades de ${form.name || "esta tienda"}.`

  function setValue<K extends keyof StoreForm>(key: K, value: StoreForm[K]) {
    setSaved(false)
    setForm((current) => ({ ...current, [key]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!/^\d+(\.\d{1,2})?$/.test(form.platform_order_fixed_fee) || Number(form.platform_order_fixed_fee) > 10000) {
      alert("Ingresa una comisión fija entre $0 y $10,000 con un máximo de dos decimales.")
      setActiveSection("billing")
      return
    }
    if (form.module_billing_enabled && !form.module_shipping_enabled) {
      alert("Facturación necesita el módulo de Envíos activo: usa sus clientes, destinatarios y tarifas.")
      setActiveSection("modules")
      return
    }

    try {
      setSaving(true)
      setSaved(false)

      let logoUrl = form.logo_url || null
      if (logoFile) {
        const { data, error } = await uploadStoreLogo(storeId, logoFile)
        if (error) throw error
        logoUrl = data
      }

      let faviconUrl = form.favicon_url || null
      if (faviconFile) {
        const { data, error } = await uploadStoreFavicon(storeId, faviconFile)
        if (error) throw error
        faviconUrl = data
      }

      let ogImageUrl = form.og_image_url || null
      if (ogImageFile) {
        const { data, error } = await uploadStoreOgImage(storeId, ogImageFile)
        if (error) throw error
        ogImageUrl = data
      }

      let storeOgImageUrl = form.store_og_image_url || null
      if (storeOgImageFile) {
        const { data, error } = await uploadStorefrontOgImage(storeId, storeOgImageFile)
        if (error) throw error
        storeOgImageUrl = data
      }

      let orderOgImageUrl = form.order_og_image_url || null
      if (orderOgImageFile) {
        const { data, error } = await uploadStoreOrderOgImage(storeId, orderOgImageFile)
        if (error) throw error
        orderOgImageUrl = data
      }

      let trackingOgImageUrl = form.tracking_og_image_url || null
      if (trackingOgImageFile) {
        const { data, error } = await uploadStoreTrackingOgImage(storeId, trackingOgImageFile)
        if (error) throw error
        trackingOgImageUrl = data
      }

      const payload = {
        name: form.name.trim(),
        slug: form.slug.trim().toLowerCase(),
        subdomain: form.subdomain.trim().toLowerCase(),
        domain: form.domain.trim() === "" ? null : form.domain.trim().toLowerCase(),
        logo_url: logoUrl,
        favicon_url: faviconUrl,
        meta_title: form.meta_title.trim() === "" ? null : form.meta_title.trim(),
        meta_description: form.meta_description.trim() === "" ? null : form.meta_description.trim(),
        og_image_url: ogImageUrl,
        store_og_image_url: storeOgImageUrl,
        order_og_image_url: orderOgImageUrl,
        tracking_og_image_url: trackingOgImageUrl,
        primary_color: form.primary_color,
        secondary_color: form.secondary_color,
        plan: form.plan,
        monthly_price: Number(form.monthly_price),
        platform_fee_enabled: form.platform_fee_enabled,
        platform_fee_percent: Number(form.platform_fee_percent) || 0,
        platform_order_fixed_fee: Number(form.platform_order_fixed_fee),
        is_active: form.is_active,
        has_landing: form.has_landing,
        module_store_enabled: form.module_store_enabled,
        storefront_language_selector: form.storefront_language_selector,
        storefront_combos_by_province: form.storefront_combos_by_province,
        storefront_fresh_products_notice: form.storefront_fresh_products_notice,
        storefront_order_request_mode: form.storefront_order_request_mode,
        storefront_template: form.storefront_template,
        checkout_local_delivery_choice: form.checkout_local_delivery_choice,
        checkout_boxes_and_combos: form.checkout_boxes_and_combos,
        checkout_square_card_surcharge: form.checkout_square_card_surcharge,
        checkout_fresh_express: form.checkout_fresh_express,
        module_shipping_enabled: form.module_shipping_enabled,
        module_pickups_enabled: form.module_pickups_enabled,
        module_menu_enabled: form.module_menu_enabled,
        module_lockers_enabled: form.module_lockers_enabled,
        locker_receiving_address: form.locker_receiving_address.trim() || null,
        locker_whatsapp: form.locker_whatsapp.trim() || null,
        module_procedures_enabled: form.module_procedures_enabled,
        procedures_public_enabled: form.procedures_public_enabled,
        module_reservas_enabled: form.module_reservas_enabled,
        module_billing_enabled: form.module_billing_enabled,
        module_analytics_enabled: form.module_analytics_enabled,
        module_marketing_enabled: form.module_marketing_enabled,
        last_payment_date: form.last_payment_date || null,
        next_payment_date: form.next_payment_date || null,
        payment_status: form.payment_status,
        notes: form.notes.trim() === "" ? null : form.notes.trim(),
        client_name: form.client_name.trim() === "" ? null : form.client_name.trim(),
        client_phone: form.client_phone.trim() === "" ? null : form.client_phone.trim(),
        client_email: form.client_email.trim() === "" ? null : form.client_email.trim(),
      }

      const [{ error: storeError }, { error: economyError }] = await Promise.all([
        updateStore(storeId, payload),
        setEconomyModuleStatus(storeId, form.module_economy_enabled),
      ])

      if (storeError) throw storeError
      if (economyError) throw economyError

      setForm((current) => ({
        ...current,
        logo_url: logoUrl || "",
        favicon_url: faviconUrl || "",
        og_image_url: ogImageUrl || "",
        store_og_image_url: storeOgImageUrl || "",
        order_og_image_url: orderOgImageUrl || "",
        tracking_og_image_url: trackingOgImageUrl || "",
      }))
      setLogoFile(null)
      setFaviconFile(null)
      setOgImageFile(null)
      setStoreOgImageFile(null)
      setOrderOgImageFile(null)
      setTrackingOgImageFile(null)
      setSaved(true)
      router.refresh()
      window.setTimeout(() => setSaved(false), 3500)
    } catch (error) {
      console.error("ERROR ACTUALIZANDO TIENDA:", error)
      alert(error instanceof Error ? error.message : "Error actualizando tienda")
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-[#f6f8fc] p-6">
        <div className="mx-auto grid min-h-[420px] max-w-7xl place-items-center rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="text-center">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-indigo-600" />
            <p className="mt-3 text-sm font-bold text-slate-500">Cargando configuración...</p>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-[#f6f8fc] px-3 py-4 md:px-6 md:py-6 xl:px-8">
      <form onSubmit={handleSubmit} className="mx-auto max-w-[1500px]">
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs font-bold text-slate-400">
          <Link href="/admin/saas" className="transition hover:text-indigo-600">SaaS</Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <Link href="/admin/stores" className="transition hover:text-indigo-600">Tiendas</Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-slate-700">{form.name}</span>
          <ChevronRight className="h-3.5 w-3.5" />
          <span>Módulos</span>
        </div>

        <section className="overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-[0_18px_60px_rgba(15,23,42,0.06)]">
          <AdminPageHeader className="!mb-0 !rounded-none !border-0 !border-b" eyebrow="Tiendas" title="Configuración de la tienda" storeName={form.name || "Tienda"}
            description="Controla los módulos, marca, dominios y configuración comercial de esta tienda."
            actions={<>
              <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-black ${form.is_active ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                {form.is_active ? "Activa" : "Inactiva"}
              </span>
              <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-600 px-6 text-sm font-black text-white shadow-[0_10px_30px_rgba(79,70,229,0.22)] transition hover:-translate-y-0.5 hover:shadow-[0_14px_35px_rgba(79,70,229,0.28)] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : saved ? <Check className="h-4 w-4" /> : <Save className="h-4 w-4" />}
                  {saving ? "Guardando..." : saved ? "Guardado" : "Guardar cambios"}
                </button>
            </>} />

          <div className="grid xl:grid-cols-[270px_minmax(0,1fr)]">
            <aside className="border-b border-slate-100 bg-slate-50/40 p-4 xl:border-b-0 xl:border-r xl:p-5">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-1">
                {sections.map((section) => {
                  const Icon = section.icon
                  const active = activeSection === section.id
                  return (
                    <button
                      key={section.id}
                      type="button"
                      onClick={() => setActiveSection(section.id)}
                      className={`flex items-center gap-3 rounded-2xl p-3 text-left transition ${
                        active ? "bg-indigo-50 text-indigo-700 shadow-sm ring-1 ring-indigo-100" : "text-slate-600 hover:bg-white hover:text-slate-900"
                      }`}
                    >
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${active ? "bg-white text-indigo-600" : "bg-white text-slate-500"}`}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-black">{section.label}</span>
                        <span className={`mt-0.5 hidden text-[11px] font-semibold xl:block ${active ? "text-indigo-400" : "text-slate-400"}`}>
                          {section.description}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </aside>

            <div className="min-w-0 p-5 md:p-7 xl:p-8">
              {activeSection === "modules" ? (
                <section>
                  <div className="mb-6">
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-500">SaaS Multiempresa</p>
                    <h2 className="mt-2 text-2xl font-black text-[#0f1f3d]">Módulos contratados</h2>
                    <p className="mt-1 max-w-3xl text-sm font-medium text-slate-500">
                      Activa o desactiva las herramientas disponibles para esta tienda. El módulo de Economía ya queda integrado aquí igual que el resto.
                    </p>
                  </div>

                  <div className="grid gap-3">
                    <ModuleCard
                      icon={ShoppingBag}
                      iconClass="bg-indigo-50 text-indigo-600"
                      title="Tienda / Marketplace"
                      description="Órdenes, productos, combos, inventario y clientes."
                      helper="Módulo principal para comercios con catálogo y ventas online."
                      checked={form.module_store_enabled}
                      onChange={(value) => setValue("module_store_enabled", value)}
                    />
                    {form.module_store_enabled && (
                      <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-4">
                        <legend className="px-1 text-sm font-semibold">Plantilla de la tienda online</legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {STOREFRONT_TEMPLATES.map((template) => {
                            const selected = form.storefront_template === template.id
                            return (
                              <label
                                key={template.id}
                                className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-3 transition ${selected ? "border-indigo-400 bg-indigo-50/60 ring-2 ring-indigo-100" : "border-slate-200 hover:border-slate-300"}`}
                              >
                                <span className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-2 text-sm font-bold text-slate-900">
                                    <input
                                      type="radio"
                                      name="storefront_template"
                                      value={template.id}
                                      checked={selected}
                                      onChange={() => setValue("storefront_template", template.id)}
                                    />
                                    {template.name}
                                  </span>
                                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${template.tier === "premium" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}>
                                    {template.tier === "premium" ? "Premium" : "Básica"}
                                  </span>
                                </span>
                                <span className="text-xs text-slate-600">{template.description}</span>
                                {form.slug && (
                                  <a
                                    href={`https://perlamarketplace.com/tienda/${encodeURIComponent(form.slug)}?plantilla=${template.id}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline"
                                  >
                                    Vista previa sin activarla <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              </label>
                            )
                          })}
                        </div>
                      </fieldset>
                    )}
                    {form.module_store_enabled && (
                      <div className="grid gap-3 rounded-xl border border-slate-200 p-4">
                        <p className="text-sm font-semibold">Opciones de la tienda online</p>
                        {([
                          ["storefront_language_selector", "Selector de idioma ES/EN", "Botón flotante para cambiar el idioma de la tienda."],
                          ["storefront_combos_by_province", "Combos por provincia", "La categoría «Combos» pide provincia y muestra solo los combos con entrega allí."],
                          ["storefront_fresh_products_notice", "Aviso de productos frescos", "Muestra el aviso de empaque en categorías y carrito con productos frescos."],
                          ["storefront_order_request_mode", "Pedido como solicitud", "Carrito y checkout de solicitud sin pago en línea (sistema de solicitudes de LyM); la tienda confirma la disponibilidad."],
                          ["checkout_local_delivery_choice", "Checkout: entrega local o envío a Cuba", "El cliente elige entre entrega local (con tarifa del checkout) y envío a Cuba."],
                          ["checkout_boxes_and_combos", "Checkout: cajas y combos por provincia", "Productos para completar caja y combos con domicilio por provincia/municipio; datos del cliente obligatorios."],
                          ["checkout_square_card_surcharge", "Checkout: recargo por tarjeta con Square", "Apagado: los pagos con Square no llevan el recargo por tarjeta."],
                          ["checkout_fresh_express", "Checkout: envío Express de frescos", "Tarifas Express, envío de frutas frescas y cargos de gestión."],
                        ] as const).map(([key, label, help]) => (
                          <div key={key} className="flex items-start justify-between gap-4">
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900">{label}</p>
                              <p className="text-xs text-slate-500">{help}</p>
                            </div>
                            <Toggle label={label} checked={form[key]} onChange={(value) => setValue(key, value)} />
                          </div>
                        ))}
                      </div>
                    )}
                    <ModuleCard
                      icon={BarChart3}
                      iconClass="bg-indigo-50 text-indigo-700"
                      title="Analíticas"
                      description="Visitas, conversiones y rendimiento comercial."
                      helper="Se configura individualmente para cada agencia o tienda."
                      checked={form.module_analytics_enabled}
                      onChange={(value) => setValue("module_analytics_enabled", value)}
                    />
                    <ModuleCard
                      icon={Share2}
                      iconClass="bg-indigo-50 text-indigo-700"
                      title="Marketing"
                      description="Promociones, recordatorios y gestores según los servicios disponibles."
                      helper="Se configura individualmente para cada agencia o tienda."
                      checked={form.module_marketing_enabled}
                      onChange={(value) => setValue("module_marketing_enabled", value)}
                    />
                    <ModuleCard
                      icon={Truck}
                      iconClass="bg-emerald-50 text-emerald-600"
                      title="Envíos"
                      description="Dashboard de envíos, viajes, todos los envíos y sus ajustes."
                      helper="Gestiona operaciones logísticas y entregas."
                      checked={form.module_shipping_enabled}
                      onChange={(value) => setValue("module_shipping_enabled", value)}
                    />
                    <ModuleCard
                      icon={FileText}
                      iconClass="bg-indigo-50 text-indigo-700"
                      title="Facturación"
                      description="Facturas con folio para envíos, remesas, viajes y tienda física, con cobros y estadísticas."
                      helper={form.module_shipping_enabled ? "La comisión por factura se fija en Billing y suscripción." : "Requiere Envíos activo: usa sus clientes, destinatarios y tarifas."}
                      checked={form.module_billing_enabled}
                      onChange={(value) => setValue("module_billing_enabled", value)}
                    />
                    <ModuleCard
                      icon={Package}
                      iconClass="bg-fuchsia-50 text-fuchsia-600"
                      title="Recogidas"
                      description="Solicitudes, rutas, clientes y zonas de recogida."
                      helper="Incluye el portal comercial de cotización y seguimiento."
                      checked={form.module_pickups_enabled}
                      onChange={(value) => setValue("module_pickups_enabled", value)}
                    />
                    <ModuleCard
                      icon={UtensilsCrossed}
                      iconClass="bg-orange-50 text-orange-600"
                      title="Menú digital"
                      description="Menú de platillos con opciones, modificadores y pedido por WhatsApp."
                      helper="Ideal para bares y restaurantes."
                      checked={form.module_menu_enabled}
                      onChange={(value) => setValue("module_menu_enabled", value)}
                    />
                    <ModuleCard icon={CalendarDays} iconClass="bg-blue-50 text-blue-600"
                      title="Casillero virtual" description="Portal de clientes, prealertas, recepción y despacho."
                      helper="Activa /casillero en el dominio de la tienda. Desactivar conserva los registros."
                      checked={form.module_lockers_enabled} onChange={(value) => setValue("module_lockers_enabled", value)} />
                    {form.module_lockers_enabled && <div className="grid gap-3 rounded-xl border border-slate-200 p-4">
                      <label className="text-sm font-semibold">Dirección de recepción del casillero
                        <textarea className={inputClass} rows={2} maxLength={400} value={form.locker_receiving_address}
                          onChange={(event) => setValue("locker_receiving_address", event.target.value)} />
                      </label>
                      <label className="text-sm font-semibold">WhatsApp del casillero con código de país
                        <input className={inputClass} type="tel" maxLength={24} value={form.locker_whatsapp}
                          onChange={(event) => setValue("locker_whatsapp", event.target.value)} />
                      </label>
                    </div>}
                    <ModuleCard icon={CalendarDays} iconClass="bg-indigo-50 text-indigo-600"
                      title="Gestión de Trámites" description="Catálogo, solicitudes, responsables y seguimiento."
                      helper="Desactivar conserva solicitudes y configuraciones."
                      checked={form.module_procedures_enabled} onChange={(value) => setValue("module_procedures_enabled", value)} />
                    <ModuleCard icon={CalendarDays} iconClass="bg-teal-50 text-teal-600"
                      title="Formulario público de trámites" description="Mostrar servicios y recibir solicitudes en la landing."
                      helper="Requiere Gestión de Trámites activa."
                      checked={form.procedures_public_enabled} onChange={(value) => setValue("procedures_public_enabled", value)} />
                    <ModuleCard
                      icon={CalendarDays}
                      iconClass="bg-blue-50 text-blue-600"
                      title="Reservas de mesas"
                      description="Croquis del local con mesas, capacidad y franjas horarias."
                      helper="Permite recibir y administrar reservas en línea."
                      checked={form.module_reservas_enabled}
                      onChange={(value) => setValue("module_reservas_enabled", value)}
                    />
                    <ModuleCard
                      icon={BarChart3}
                      iconClass="bg-violet-50 text-violet-600"
                      title="Economía y rentabilidad"
                      description="Controla costos, gastos, márgenes, ROI e inventario valorizado."
                      helper="Herramientas financieras para entender cuánto inviertes, vendes y ganas."
                      checked={form.module_economy_enabled}
                      onChange={(value) => setValue("module_economy_enabled", value)}
                      badge="Nuevo"
                    />
                  </div>

                  <div className="mt-5 flex items-start gap-3 rounded-2xl border border-blue-100 bg-blue-50/70 p-4">
                    <Info className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
                    <div>
                      <p className="text-sm font-black text-blue-900">El Super Admin conserva acceso total</p>
                      <p className="mt-1 text-xs font-semibold leading-5 text-blue-700/80">
                        Estos interruptores controlan qué módulos quedan habilitados para la tienda. Después de activar Economía y guardar, aparecerá en el menú administrativo de esa tienda.
                      </p>
                    </div>
                    <ParentStoreCard storeId={storeId} />
                  </div>
                </section>
              ) : null}

              {activeSection === "general" ? (
                <section>
                  <div className="mb-6">
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-500">Configuración base</p>
                    <h2 className="mt-2 text-2xl font-black text-[#0f1f3d]">Información general</h2>
                    <p className="mt-1 text-sm font-medium text-slate-500">Datos principales y estado operativo de la tienda.</p>
                  </div>

                  <div className="grid gap-5 md:grid-cols-2">
                    <div className="md:col-span-2">
                      <FieldLabel>Nombre de la tienda</FieldLabel>
                      <input required className={inputClass} value={form.name} onChange={(e) => setValue("name", e.target.value)} />
                    </div>
                    <div>
                      <FieldLabel>Slug</FieldLabel>
                      <input required className={inputClass} value={form.slug} onChange={(e) => setValue("slug", sanitizeSlug(e.target.value))} />
                    </div>
                    <div>
                      <FieldLabel>Plan</FieldLabel>
                      <select className={inputClass} value={form.plan} onChange={(e) => setValue("plan", e.target.value)}>
                        <option value="basic">Basic</option>
                        <option value="pro">Pro</option>
                        <option value="enterprise">Enterprise</option>
                      </select>
                    </div>
                  </div>

                  <div className="mt-6 grid gap-4 md:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 p-5">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-black text-slate-900">Tienda activa</p>
                          <p className="mt-1 text-xs font-semibold text-slate-500">Controla si la tienda está operativa dentro de la plataforma.</p>
                        </div>
                        <Toggle checked={form.is_active} onChange={(value) => setValue("is_active", value)} label="Estado de la tienda" />
                      </div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 p-5">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="font-black text-slate-900">Landing pública</p>
                          <p className="mt-1 text-xs font-semibold text-slate-500">Muestra la landing antes de entrar a /tienda.</p>
                        </div>
                        <Toggle checked={form.has_landing} onChange={(value) => setValue("has_landing", value)} label="Landing pública" />
                      </div>
                    </div>
                  </div>
                </section>
              ) : null}

              {activeSection === "domains" ? (
                <section>
                  <div className="mb-6">
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-500">Presencia web</p>
                    <h2 className="mt-2 text-2xl font-black text-[#0f1f3d]">Dominios y URLs</h2>
                    <p className="mt-1 text-sm font-medium text-slate-500">Configura el subdominio de Perla Marketplace y un dominio personalizado.</p>
                  </div>

                  <div className="grid gap-5 md:grid-cols-2">
                    <div>
                      <FieldLabel>Subdominio</FieldLabel>
                      <input required className={inputClass} value={form.subdomain} onChange={(e) => setValue("subdomain", sanitizeSlug(e.target.value))} />
                      <p className="mt-2 text-xs font-semibold text-slate-400">https://{form.subdomain || "mi-tienda"}.perlamarketplace.com</p>
                    </div>
                    <div>
                      <FieldLabel>Dominio personalizado</FieldLabel>
                      <input className={inputClass} placeholder="mitienda.com" value={form.domain} onChange={(e) => setValue("domain", e.target.value)} />
                      <p className="mt-2 text-xs font-semibold text-slate-400">Déjalo vacío si la tienda usa solo el subdominio.</p>
                    </div>
                  </div>

                  <div className="mt-6 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-xs font-black uppercase tracking-wider text-indigo-500">URL pública actual</p>
                        <p className="mt-1 break-all font-black text-indigo-950">{publicUrl}</p>
                      </div>
                      <a href={publicUrl} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-black text-indigo-700 shadow-sm ring-1 ring-indigo-100">
                        Abrir sitio <ExternalLink className="h-4 w-4" />
                      </a>
                    </div>
                  </div>
                </section>
              ) : null}

              {activeSection === "brand" ? (
                <section>
                  <div className="mb-6">
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-500">Identidad visual</p>
                    <h2 className="mt-2 text-2xl font-black text-[#0f1f3d]">Marca y SEO</h2>
                    <p className="mt-1 text-sm font-medium text-slate-500">Logo, colores y presentación cuando la tienda se comparte.</p>
                  </div>

                  <div className="grid gap-5 lg:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 p-5">
                      <div className="flex items-center gap-3">
                        <div className="grid h-12 w-12 place-items-center overflow-hidden rounded-2xl bg-slate-100">
                          {form.logo_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={form.logo_url} alt="Logo" className="h-full w-full object-cover" />
                          ) : <ImageIcon className="h-5 w-5 text-slate-400" />}
                        </div>
                        <div>
                          <p className="font-black text-slate-900">Logo de la tienda</p>
                          <p className="text-xs font-semibold text-slate-400">PNG, JPG o WebP</p>
                        </div>
                      </div>
                      <label className="mt-4 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm font-black text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600">
                        <Upload className="h-4 w-4" /> Elegir logo
                        <input type="file" accept="image/*" className="hidden" onChange={(e) => setLogoFile(e.target.files?.[0] || null)} />
                      </label>
                      {logoFile ? <p className="mt-2 text-xs font-bold text-emerald-600">Seleccionado: {logoFile.name}</p> : null}
                    </div>

                    <div className="rounded-2xl border border-slate-200 p-5">
                      <div className="flex items-center gap-3">
                        <div className="grid h-12 w-12 place-items-center rounded-2xl bg-slate-100"><Globe2 className="h-5 w-5 text-slate-500" /></div>
                        <div>
                          <p className="font-black text-slate-900">Favicon</p>
                          <p className="text-xs font-semibold text-slate-400">Ícono del navegador</p>
                        </div>
                      </div>
                      <label className="mt-4 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm font-black text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600">
                        <Upload className="h-4 w-4" /> Elegir favicon
                        <input type="file" accept="image/*,.ico" className="hidden" onChange={(e) => setFaviconFile(e.target.files?.[0] || null)} />
                      </label>
                      {faviconFile ? <p className="mt-2 text-xs font-bold text-emerald-600">Seleccionado: {faviconFile.name}</p> : null}
                    </div>
                  </div>

                  <div className="mt-5 grid gap-5 md:grid-cols-2">
                    <div>
                      <FieldLabel>Color principal</FieldLabel>
                      <div className="flex items-center gap-3 rounded-2xl border border-slate-200 p-2">
                        <input type="color" className="h-10 w-12 cursor-pointer rounded-xl border-0 bg-transparent" value={form.primary_color} onChange={(e) => setValue("primary_color", e.target.value)} />
                        <input className="min-w-0 flex-1 bg-transparent px-2 text-sm font-black uppercase text-slate-700 outline-none" value={form.primary_color} onChange={(e) => setValue("primary_color", e.target.value)} />
                      </div>
                    </div>
                    <div>
                      <FieldLabel>Color secundario</FieldLabel>
                      <div className="flex items-center gap-3 rounded-2xl border border-slate-200 p-2">
                        <input type="color" className="h-10 w-12 cursor-pointer rounded-xl border-0 bg-transparent" value={form.secondary_color} onChange={(e) => setValue("secondary_color", e.target.value)} />
                        <input className="min-w-0 flex-1 bg-transparent px-2 text-sm font-black uppercase text-slate-700 outline-none" value={form.secondary_color} onChange={(e) => setValue("secondary_color", e.target.value)} />
                      </div>
                    </div>
                  </div>

                  <div className="mt-7 border-t border-slate-100 pt-7">
                    <div className="mb-5 flex items-center gap-3">
                      <Search className="h-5 w-5 text-indigo-600" />
                      <div>
                        <h3 className="font-black text-slate-900">SEO y vista al compartir</h3>
                        <p className="text-xs font-semibold text-slate-400">Controla cómo aparece la tienda en Google, WhatsApp y redes.</p>
                      </div>
                    </div>

                    <div className="grid gap-5">
                      <div>
                        <FieldLabel>Título SEO</FieldLabel>
                        <input className={inputClass} placeholder={seoTitle} value={form.meta_title} onChange={(e) => setValue("meta_title", e.target.value)} />
                      </div>
                      <div>
                        <FieldLabel>Descripción SEO</FieldLabel>
                        <textarea rows={3} className={inputClass} placeholder={seoDescription} value={form.meta_description} onChange={(e) => setValue("meta_description", e.target.value)} />
                      </div>
                    </div>

                    <div className="mt-6">
                      <div className="mb-4">
                        <h4 className="font-black text-slate-900">Imágenes para compartir por sección</h4>
                        <p className="mt-1 text-xs font-semibold leading-5 text-slate-400">
                          Cada enlace usa su imagen correspondiente. Si dejas una vacía, el sistema utiliza automáticamente la imagen general.
                        </p>
                      </div>
                      <div className="grid gap-5 xl:grid-cols-2">
                        <SocialImageCard
                          title="Sitio general"
                          description="Landing principal y páginas informativas."
                          previewUrl={ogPreviewUrl}
                          selectedFile={ogImageFile}
                          onSelect={setOgImageFile}
                        />
                        <SocialImageCard
                          title="Tienda online"
                          description="Catálogo, categorías, productos y carrito."
                          previewUrl={storeOgPreviewUrl || ogPreviewUrl}
                          selectedFile={storeOgImageFile}
                          onSelect={setStoreOgImageFile}
                        />
                        <SocialImageCard
                          title="Estado del pedido"
                          description="Enlaces públicos /pedido/[número]."
                          previewUrl={orderOgPreviewUrl || storeOgPreviewUrl || ogPreviewUrl}
                          selectedFile={orderOgImageFile}
                          onSelect={setOrderOgImageFile}
                        />
                        <SocialImageCard
                          title="Rastreo de envío"
                          description="Buscador y enlaces /rastrear/[código]."
                          previewUrl={trackingOgPreviewUrl || ogPreviewUrl}
                          selectedFile={trackingOgImageFile}
                          onSelect={setTrackingOgImageFile}
                        />
                      </div>
                    </div>
                  </div>
                </section>
              ) : null}

              {activeSection === "billing" ? (
                <section>
                  <div className="mb-6">
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-500">Finanzas SaaS</p>
                    <h2 className="mt-2 text-2xl font-black text-[#0f1f3d]">Billing y suscripción</h2>
                    <p className="mt-1 text-sm font-medium text-slate-500">Plan mensual, estado de pago y comisión de plataforma.</p>
                    <Link href={`/admin/stores/billing?store=${storeId}`} className="mt-3 inline-flex font-bold text-indigo-700 hover:underline">
                      Ver facturas y registrar pagos
                    </Link>
                  </div>

                  <div className="grid gap-5 md:grid-cols-3">
                    <div>
                      <FieldLabel>Plan</FieldLabel>
                      <select className={inputClass} value={form.plan} onChange={(e) => setValue("plan", e.target.value)}>
                        <option value="basic">Basic</option>
                        <option value="pro">Pro</option>
                        <option value="enterprise">Enterprise</option>
                      </select>
                    </div>
                    <div>
                      <FieldLabel>Mensualidad</FieldLabel>
                      <input type="number" min="0" step="0.01" className={inputClass} value={form.monthly_price} onChange={(e) => setValue("monthly_price", Number(e.target.value))} />
                    </div>
                    <div>
                      <FieldLabel>Estado de pago</FieldLabel>
                      <select className={inputClass} value={form.payment_status} onChange={(e) => setValue("payment_status", e.target.value)}>
                        <option value="pending">Pendiente</option>
                        <option value="paid">Pagado</option>
                        <option value="overdue">Atrasado</option>
                        <option value="cancelled">Cancelado</option>
                      </select>
                    </div>
                    <div>
                      <FieldLabel>Último pago</FieldLabel>
                      <input type="date" className={inputClass} value={form.last_payment_date} onChange={(e) => setValue("last_payment_date", e.target.value)} />
                    </div>
                    <div>
                      <FieldLabel>Próximo pago</FieldLabel>
                      <input type="date" className={inputClass} value={form.next_payment_date} onChange={(e) => setValue("next_payment_date", e.target.value)} />
                    </div>
                  </div>

                  <div className="mt-6 max-w-xs">
                    <label className="block text-sm font-bold text-slate-700" htmlFor="platform-order-fixed-fee">Comisión fija por orden de tienda (USD)</label>
                    <input id="platform-order-fixed-fee" type="number" min="0" max="10000" step="0.01" required className={inputClass} value={form.platform_order_fixed_fee} onChange={(e) => setValue("platform_order_fixed_fee", e.target.value)} />
                    <p className="mt-1 text-xs text-slate-500">Aplica a nuevas órdenes. Usa $0 para desactivar el fijo.</p>
                  </div>
                  <ShippingBillingSettings key={storeId} storeId={storeId} />
                  <BillingModuleSettings key={"billing-" + storeId} storeId={storeId} />

                  <div className="mt-7 rounded-2xl border border-slate-200 p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex items-center gap-2"><CircleDollarSign className="h-5 w-5 text-emerald-600" /><h3 className="font-black text-slate-900">Comisión de plataforma</h3></div>
                        <p className="mt-1 max-w-2xl text-xs font-semibold leading-5 text-slate-500">Suma automáticamente un porcentaje al precio mostrado al cliente sin modificar el precio base del producto.</p>
                      </div>
                      <Toggle checked={form.platform_fee_enabled} onChange={(value) => setValue("platform_fee_enabled", value)} label="Comisión de plataforma" />
                    </div>

                    {form.platform_fee_enabled ? (
                      <div className="mt-5 max-w-xs">
                        <FieldLabel>Porcentaje de comisión (%)</FieldLabel>
                        <input type="number" min="0" max="100" step="0.01" className={inputClass} value={form.platform_fee_percent} onChange={(e) => setValue("platform_fee_percent", e.target.value)} />
                      </div>
                    ) : null}

                  </div>

                  {settlementHistory.length > 0 ? (
                    <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200">
                      <div className="border-b border-slate-100 bg-slate-50 px-4 py-3"><p className="text-sm font-black text-slate-700">Liquidaciones anteriores de comisión</p></div>
                      <div className="divide-y divide-slate-100">
                        {settlementHistory.slice(0, 6).map((item) => (
                          <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                            <div><p className="font-bold text-slate-700">${Number(item.fee_amount || 0).toFixed(2)}</p><p className="text-xs font-semibold text-slate-400">{item.registered_at ? new Date(item.registered_at).toLocaleDateString("es") : ""}</p></div>
                            <span className="text-xs font-bold text-slate-500">${Number(item.sales_amount || 0).toFixed(2)} en ventas</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {activeSection === "client" ? (
                <section>
                  <div className="mb-6">
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-500">CRM interno</p>
                    <h2 className="mt-2 text-2xl font-black text-[#0f1f3d]">Cliente y notas</h2>
                    <p className="mt-1 text-sm font-medium text-slate-500">Información privada para administrar la relación con el negocio.</p>
                  </div>

                  <div className="grid gap-5 md:grid-cols-2">
                    <div>
                      <FieldLabel>Nombre del cliente</FieldLabel>
                      <input className={inputClass} value={form.client_name} onChange={(e) => setValue("client_name", e.target.value)} />
                    </div>
                    <div>
                      <FieldLabel>Teléfono / WhatsApp</FieldLabel>
                      <PhoneCountryField name="client_phone" className="w-full" placeholder="Número de teléfono" value={form.client_phone} onChange={(e) => setValue("client_phone", e.target.value)} />
                    </div>
                    <div className="md:col-span-2">
                      <FieldLabel>Email</FieldLabel>
                      <input type="email" className={inputClass} value={form.client_email} onChange={(e) => setValue("client_email", e.target.value)} />
                    </div>
                    <div className="md:col-span-2">
                      <FieldLabel>Notas internas</FieldLabel>
                      <textarea rows={6} className={inputClass} value={form.notes} onChange={(e) => setValue("notes", e.target.value)} placeholder="Acuerdos, seguimiento, solicitudes especiales..." />
                    </div>
                  </div>

                  <div className="mt-6 flex flex-wrap gap-3">
                    <Link href={`/admin/stores/${storeId}/users`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-black text-slate-700 transition hover:border-indigo-200 hover:text-indigo-600">
                      <UserRound className="h-4 w-4" /> Administrar usuarios
                    </Link>
                    <Link href="/admin/stores" className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-3 text-sm font-black text-slate-700">
                      <ArrowLeft className="h-4 w-4" /> Volver a tiendas
                    </Link>
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        </section>
      </form>
    </main>
  )
}
