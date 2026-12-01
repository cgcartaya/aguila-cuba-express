"use client";

import { useState } from "react";
import {
  Building2,
  ExternalLink,
  FileDown,
  MessageCircle,
  Printer,
  Tag,
  ShoppingBag,
  Share2,
  X,
} from "lucide-react";

import { createShippingDocumentLink } from "@/lib/services/shipping-document-links";
import { publicStoreOrigin } from "@/lib/saas/store-branding";
import type { Shipment } from "@/lib/shipping/types";

type MessageKind = "invoice" | "promotion";
type PromotionStore = {
  name: string;
  slug: string;
  domain?: string | null;
  subdomain?: string | null;
  has_landing?: boolean | null;
  module_landing_enabled?: boolean | null;
  module_store_enabled?: boolean | null;
};

function onlyDigits(value?: string | null) {
  return String(value || "").replace(/\D/g, "");
}

function currency(value: number) {
  return `$${Number(value || 0).toFixed(2)}`;
}

function buildInvoiceMessage(shipment: Shipment, storeName: string, invoicePath: string, store?: PromotionStore | null) {
  const baseUrl = publicStoreOrigin(store) || (typeof window !== "undefined" ? window.location.origin : "");
  const trackingCode = shipment.tracking_code || shipment.id;

  const invoiceUrl =
    `${baseUrl}${invoicePath}`;

  const trackingUrl =
    `${baseUrl}/rastrear/${encodeURIComponent(trackingCode)}`;

  return [
    `🧾 *${storeName}*`,
    "",
    `Hola ${shipment.sender_name || ""}, aquí tiene la información de su operación.`,
    "",
    `Código de rastreo: *${trackingCode}*`,
    `Destinatario: ${shipment.recipient_name || "Sin especificar"}`,
    ...(shipment.recipient_phone_alt ? [`Teléfono alternativo: ${shipment.recipient_phone_alt}`] : []),
    `Total de la factura: *${currency(shipment.service_price)}*`,
    `Saldo pendiente: *${currency(shipment.balance_due)}*`,
    "",
    "📄 *Ver o descargar factura:*",
    invoiceUrl,
    "",
    "📦 *Rastrear el envío:*",
    trackingUrl,
  ].join("\n");
}

function getStorefrontUrl(store: PromotionStore) {
  const hasLanding = store.has_landing || store.module_landing_enabled;
  const domain = store.domain
    ?.trim()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/$/, "");

  if (domain) {
    return `https://${domain}${hasLanding ? "/tienda" : ""}`;
  }

  const subdomain = store.subdomain?.trim().toLowerCase();
  if (subdomain) {
    return `https://${subdomain}.perlamarketplace.com${hasLanding ? "/tienda" : ""}`;
  }

  return `https://perlamarketplace.com/tienda/${encodeURIComponent(store.slug)}`;
}

function buildStorePromotionMessage(store: PromotionStore) {
  const storefrontUrl = getStorefrontUrl(store);
  const catalogDescription =
    store.slug === "aguila"
      ? "En nuestra tienda online encontrarás alimentos, carnes, bebidas, aseo, combos y mucho más."
      : "En nuestra tienda online encontrarás productos, ofertas y combos disponibles para comprar desde tu teléfono.";

  return [
    "🛒 *¿YA CONOCES NUESTRA TIENDA ONLINE?*",
    "",
    "Ya hiciste tu envío. Ahora también puedes hacerles la compra.",
    "",
    catalogDescription,
    "",
    "⚡ Compra online y nosotros nos encargamos de la entrega.",
    "",
    "🔥 *Mira las ofertas disponibles hoy:*",
    storefrontUrl,
    "",
    `*${store.name.toUpperCase()}*`,
    "Envíos + Tienda Online",
  ].join("\n");
}

function openWhatsApp(
  type: "normal" | "business",
  phone: string,
  message: string
) {
  const cleanPhone = onlyDigits(phone);
  const encodedMessage = encodeURIComponent(message);
  const webFallback = `https://wa.me/${cleanPhone}?text=${encodedMessage}`;

  if (/Android/i.test(navigator.userAgent)) {
    const packageName =
      type === "business" ? "com.whatsapp.w4b" : "com.whatsapp";

    const intentUrl =
      `intent://send?phone=${cleanPhone}&text=${encodedMessage}` +
      `#Intent;scheme=whatsapp;package=${packageName};` +
      `S.browser_fallback_url=${encodeURIComponent(webFallback)};end`;

    window.location.href = intentUrl;
    return;
  }

  window.open(webFallback, "_blank", "noopener,noreferrer");
}

export default function InvoiceActions({
  shipment,
  store,
  compact = false,
  readOnly = false,
}: {
  shipment: Shipment;
  store?: PromotionStore | null;
  compact?: boolean;
  readOnly?: boolean;
}) {
  const [messageKind, setMessageKind] = useState<MessageKind | null>(null);

  const phone = shipment.sender_phone || "";
  const [invoicePath, setInvoicePath] = useState("");
  const [creatingLink, setCreatingLink] = useState(false);
  const [linkError, setLinkError] = useState("");
  const invoiceUrl = `/admin/shipping/${encodeURIComponent(shipment.id)}/invoice`;

  async function shareInvoice() {
    setCreatingLink(true);
    setLinkError("");
    try {
      const path = await createShippingDocumentLink(shipment.id);
      if (!path) {
        setLinkError("No se pudo crear el enlace de la factura.");
        return;
      }
      setInvoicePath(path);
      setMessageKind("invoice");
    } catch {
      setLinkError("No se pudo crear el enlace de la factura.");
    } finally {
      setCreatingLink(false);
    }
  }
  const storeName = store?.name || "Agencia de envíos";
  const message =
    messageKind === "promotion" && store
      ? buildStorePromotionMessage(store)
      : buildInvoiceMessage(shipment, storeName, invoicePath, store);

  return (
    <>
      <div className="shipping-actions-grid grid w-full min-w-0 grid-cols-2 gap-2 xl:flex xl:w-auto xl:flex-wrap xl:justify-end">
        <a
          href={invoiceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-w-0 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-800 transition hover:border-blue-300 hover:bg-blue-50 sm:px-4"
        >
          <Printer size={17} />
          {compact ? "Factura" : "Ver factura"}
        </a>

        {shipment.contains_package && <a href={`/admin/shipping/${encodeURIComponent(shipment.id)}/label`} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-800 hover:bg-blue-50"><Tag size={17} /> Etiqueta / Contenido</a>}

        {!compact && !readOnly && shipment.contains_package && !shipment.products_only && (
          <a href={`/admin/shipping/${encodeURIComponent(shipment.id)}/carrier-documents`}
            className="inline-flex min-w-0 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-800 hover:bg-blue-50">
            <FileDown size={17} /> Documentos del transportista
          </a>
        )}

        {!readOnly && <button
          type="button"
          disabled={creatingLink}
          onClick={() => void shareInvoice()}
          className="inline-flex min-w-0 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-3 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 sm:px-4"
        >
          <Share2 size={17} />
          {compact ? "WhatsApp" : "Compartir factura"}
        </button>}

        {!readOnly && store && store.module_store_enabled !== false && (
          <button
            type="button"
            onClick={() => setMessageKind("promotion")}
            className="shipping-promo-action col-span-2 inline-flex min-w-0 items-center justify-center gap-2 rounded-2xl bg-violet-600 px-3 py-2.5 text-sm font-bold text-white transition hover:bg-violet-700 sm:px-4 xl:col-span-1"
            title="Enviar un segundo mensaje promocionando la tienda"
          >
            <ShoppingBag size={17} />
            {compact ? "Promo" : "Promocionar tienda"}
          </button>
        )}
      </div>

      {linkError && <p role="alert" className="text-sm text-red-700">{linkError}</p>}
      {messageKind && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[2rem] bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-emerald-700">
                  {messageKind === "promotion" ? "Promoción de la tienda" : "Compartir operación"}
                </p>

                <h2 className="mt-1 text-2xl font-extrabold text-slate-950">
                  {messageKind === "promotion" ? "Enviar segundo mensaje" : "Elige WhatsApp"}
                </h2>

                <p className="mt-2 text-sm font-medium leading-6 text-slate-500">
                  {messageKind === "promotion"
                    ? "Se abrirá un mensaje separado con la promoción y el enlace directo a la tienda. Podrás revisarlo antes de enviarlo."
                    : "El mensaje incluirá el enlace de la factura descargable, el código y el enlace público de rastreo."}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setMessageKind(null)}
                className="rounded-xl border border-slate-200 p-2 text-slate-500 transition hover:bg-slate-50"
                aria-label="Cerrar"
              >
                <X size={18} />
              </button>
            </div>

            {!phone && (
              <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-800">
                Este envío no tiene teléfono del remitente.
              </div>
            )}

            <div className="mt-6 grid gap-3">
              <button
                type="button"
                disabled={!phone}
                onClick={() =>
                  openWhatsApp(
                    "normal",
                    phone,
                    message
                  )
                }
                className="flex items-center gap-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-4 text-left transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-600 text-white">
                  <MessageCircle size={22} />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold text-emerald-950">
                    WhatsApp normal
                  </span>
                  <span className="text-sm font-medium text-emerald-800/70">
                    Cuenta personal o WhatsApp Web
                  </span>
                </span>
              </button>

              <button
                type="button"
                disabled={!phone}
                onClick={() =>
                  openWhatsApp(
                    "business",
                    phone,
                    message
                  )
                }
                className="flex items-center gap-4 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-left transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-700 text-white">
                  <Building2 size={22} />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold text-blue-950">
                    WhatsApp Business
                  </span>
                  <span className="text-sm font-medium text-blue-800/70">
                    En Android intenta abrir Business directamente
                  </span>
                </span>
              </button>
            </div>

            {messageKind === "promotion" ? (
              <div className="mt-5 rounded-2xl border border-violet-100 bg-violet-50 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-violet-800">
                  <ShoppingBag size={17} />
                  Promoción separada de la factura
                </div>
                <div className="mt-2 flex items-center gap-2 text-sm font-semibold text-violet-800">
                  <ExternalLink size={17} />
                  Enlace directo a {storeName}
                </div>
              </div>
            ) : (
              <div className="mt-5 rounded-2xl bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                  <FileDown size={17} className="text-blue-700" />
                  Factura descargable desde la web
                </div>

                <div className="mt-2 flex items-center gap-2 text-sm font-semibold text-slate-600">
                  <ExternalLink size={17} className="text-blue-700" />
                  Rastreo público incluido
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
