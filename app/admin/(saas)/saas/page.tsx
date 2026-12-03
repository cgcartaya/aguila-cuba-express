export const dynamic = "force-dynamic"
export const revalidate = 0

import Link from "next/link"
import {
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  ChevronRight,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  Store,
} from "lucide-react"

import { getStores } from "@/lib/services/stores"
import MarkPaidButton from "@/components/admin/saas/MarkPaidButton"
import LiveOpsDashboard from "@/components/admin/saas/live/LiveOpsDashboard"

function cleanPhone(phone?: string | null) {
  return (phone || "").replace(/\D/g, "")
}

function getUpcomingPaymentMessage(store: {
  name: string
  client_name?: string | null
  monthly_price?: number | null
  next_payment_date?: string | null
}) {
  return `Hola ${store.client_name || ""}, te recordamos que la mensualidad de ${store.name} vence el ${store.next_payment_date || "próximamente"}. El monto pendiente es de $${store.monthly_price || 0}. Gracias por mantener activo tu servicio.`
}

function getOverduePaymentMessage(store: {
  name: string
  client_name?: string | null
  monthly_price?: number | null
  next_payment_date?: string | null
}) {
  return `Hola ${store.client_name || ""}, la mensualidad de ${store.name} venció el ${store.next_payment_date || "recientemente"}. Para evitar la suspensión del servicio, por favor realiza el pago de $${store.monthly_price || 0}.`
}

function getWhatsappLink(phone: string | null | undefined, message: string) {
  const cleanedPhone = cleanPhone(phone)
  if (!cleanedPhone) return null
  return `https://wa.me/${cleanedPhone}?text=${encodeURIComponent(message)}`
}

function formatDate(date?: string | null) {
  if (!date) return "Sin registrar"
  const value = new Date(`${date}T12:00:00`)
  if (Number.isNaN(value.getTime())) return date
  return value.toLocaleDateString("es", {
    year: "numeric",
    month: "short",
    day: "numeric",
  })
}

function daysUntil(date?: string | null) {
  if (!date) return null
  const now = new Date()
  const target = new Date(`${date}T23:59:59`)
  if (Number.isNaN(target.getTime())) return null
  return Math.ceil((target.getTime() - now.getTime()) / 86400000)
}

export default async function AdminSaasDashboardPage() {
  const stores = await getStores()
  const today = new Date()

  const overdueStores = stores.filter((store) => {
    if (!store.next_payment_date) return false
    return (
      new Date(`${store.next_payment_date}T23:59:59`) < today &&
      store.payment_status !== "paid"
    )
  })

  const upcomingStores = stores.filter((store) => {
    if (!store.next_payment_date) return false
    const diffDays = daysUntil(store.next_payment_date)
    return diffDays !== null && diffDays >= 0 && diffDays <= 5 && store.payment_status !== "paid"
  })

  const paymentAlerts = [
    ...overdueStores.map((store) => ({ store, overdue: true })),
    ...upcomingStores.map((store) => ({ store, overdue: false })),
  ]

  return (
    <main className="min-h-screen bg-[#f6f8fc] px-4 py-5 md:px-6 xl:px-8">
      <div className="mx-auto max-w-[1500px] space-y-5">
        <section className="flex flex-col gap-4 rounded-[28px] border border-slate-200/80 bg-white p-6 shadow-[0_10px_35px_rgba(15,23,42,0.04)] lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-sm font-bold text-slate-400">Bienvenido, Super Admin</p>
            <h1 className="mt-1 text-3xl font-black tracking-tight text-[#071a3d] md:text-4xl">
              Centro de operaciones
            </h1>
            <p className="mt-2 text-sm font-semibold text-slate-500">
              Lo que está pasando ahora en todas tus tiendas: envíos, órdenes, recogidas, folios y cobros.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin/saas/metrics"
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-black text-slate-600 transition hover:bg-slate-50"
            >
              <BarChart3 size={16} />
              Tendencias
            </Link>
            <Link
              href="/admin/stores"
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-3 text-sm font-black text-white shadow-lg shadow-blue-600/15 transition hover:bg-blue-700"
            >
              Ver tiendas
              <ArrowRight size={16} />
            </Link>
          </div>
        </section>

        <LiveOpsDashboard />

        {/* Cobros de mensualidades: solo ocupa espacio cuando hay algo que hacer */}
        {paymentAlerts.length === 0 ? (
          <p className="flex items-center gap-2 rounded-2xl border border-emerald-100 bg-emerald-50 px-5 py-3 text-sm font-bold text-emerald-800">
            <CheckCircle2 size={16} />
            Mensualidades al día: sin pagos atrasados ni vencimientos en los próximos 5 días.
          </p>
        ) : (
          <section className="rounded-[28px] border border-slate-200/80 bg-white p-5 shadow-[0_8px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-wide text-amber-600">Cobros</p>
                <h2 className="mt-1 text-xl font-black text-[#071a3d]">Mensualidades que requieren acción</h2>
              </div>
              <span className="rounded-full bg-rose-50 px-3 py-1.5 text-xs font-black text-rose-600">
                {overdueStores.length} atrasado(s) · {upcomingStores.length} próximo(s)
              </span>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              {paymentAlerts.map(({ store, overdue }) => {
                const message = overdue
                  ? getOverduePaymentMessage(store)
                  : getUpcomingPaymentMessage(store)
                const whatsappLink = getWhatsappLink(store.client_phone, message)
                const remaining = daysUntil(store.next_payment_date)
                return (
                  <div
                    key={store.id}
                    className={`rounded-2xl border p-4 ${
                      overdue ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50/60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-black text-[#071a3d]">{store.name}</p>
                        <p className="mt-1 text-sm font-semibold text-slate-500">
                          Cliente: {store.client_name || "Sin registrar"}
                        </p>
                        <p className={`mt-1 text-sm font-bold ${overdue ? "text-rose-700" : "text-amber-700"}`}>
                          {overdue
                            ? `Venció ${formatDate(store.next_payment_date)}`
                            : remaining === 0
                              ? "Vence hoy"
                              : `Vence en ${remaining} día(s)`}
                        </p>
                      </div>
                      <p className="text-xl font-black text-[#071a3d]">
                        ${Number(store.monthly_price || 0).toFixed(2)}
                      </p>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <MarkPaidButton
                        storeId={store.id}
                        currentNextPaymentDate={store.next_payment_date}
                      />
                      {whatsappLink && (
                        <a
                          href={whatsappLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-black text-white"
                        >
                          <MessageCircle size={16} />
                          WhatsApp
                        </a>
                      )}
                      <Link
                        href={`/admin/stores/${store.id}/edit`}
                        className="inline-flex items-center gap-2 rounded-xl bg-[#071a3d] px-4 py-2.5 text-sm font-black text-white"
                      >
                        <Pencil size={16} />
                        Gestionar
                      </Link>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        <section className="overflow-hidden rounded-[28px] border border-slate-200/80 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.04)]">
          <div className="flex flex-col gap-4 border-b border-slate-100 p-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-black uppercase tracking-wide text-blue-600">Cartera</p>
              <h2 className="mt-1 text-xl font-black text-[#071a3d]">Clientes SaaS</h2>
              <p className="mt-1 text-sm font-semibold text-slate-400">
                Información comercial y estado de todos los clientes registrados.
              </p>
            </div>

            <Link
              href="/admin/stores"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-black text-white"
            >
              Gestionar tiendas
              <ChevronRight size={16} />
            </Link>
          </div>

          <div className="divide-y divide-slate-100">
            {stores.map((store) => {
              const message = getUpcomingPaymentMessage(store)
              const whatsappLink = getWhatsappLink(store.client_phone, message)

              return (
                <article
                  key={store.id}
                  className="grid gap-4 p-5 transition hover:bg-slate-50/70 xl:grid-cols-[1.25fr_1.25fr_.8fr_.75fr_1fr] xl:items-center"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-2xl text-white shadow-sm"
                      style={{ backgroundColor: store.primary_color || "#071a3d" }}
                    >
                      {store.logo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={store.logo_url} alt={store.name} className="h-full w-full object-cover" />
                      ) : (
                        <Building2 size={20} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate font-black text-[#071a3d]">{store.name}</h3>
                      <p className="truncate text-sm font-semibold text-slate-400">
                        Cliente: {store.client_name || "Sin registrar"}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1 text-xs font-semibold text-slate-500">
                    <p className="flex items-center gap-2">
                      <Phone size={13} />
                      {store.client_phone || "Sin teléfono"}
                    </p>
                    <p className="flex items-center gap-2">
                      <Mail size={13} />
                      {store.client_email || "Sin email"}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">
                      {store.plan || "Sin plan"}
                    </span>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-black ${
                        store.is_active
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-rose-100 text-rose-600"
                      }`}
                    >
                      {store.is_active ? "Activa" : "Suspendida"}
                    </span>
                  </div>

                  <div>
                    <span className="rounded-full bg-blue-100 px-3 py-1.5 text-xs font-black text-blue-700">
                      ${Number(store.monthly_price || 0).toFixed(0)}/mes
                    </span>
                    <p className="mt-2 text-xs font-semibold text-slate-400">
                      Próximo pago
                    </p>
                    <p className="text-xs font-black text-slate-700">
                      {formatDate(store.next_payment_date)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 xl:justify-end">
                    {whatsappLink && (
                      <a
                        href={whatsappLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-black text-white"
                      >
                        <MessageCircle size={14} />
                        WhatsApp
                      </a>
                    )}
                    <Link
                      href={`/admin/stores/${store.id}/edit`}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#071a3d] px-3 py-2 text-xs font-black text-white"
                    >
                      <Pencil size={14} />
                      Editar
                    </Link>
                  </div>
                </article>
              )
            })}

            {stores.length === 0 && (
              <div className="p-10 text-center">
                <Store className="mx-auto text-slate-300" size={34} />
                <p className="mt-3 font-black text-slate-600">Todavía no hay clientes SaaS.</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
