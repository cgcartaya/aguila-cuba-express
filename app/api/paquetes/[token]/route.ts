import { supabaseAdmin } from "@/lib/supabase-admin";
import { getShippingStatusLabel } from "@/lib/shipping/types";

// Ficha pública de un bulto (la abre el QR de la etiqueta 4 × 6).
// Funciona en cualquier dominio de la plataforma porque /api no se reescribe.
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
};

const escape = (text: string) => text.replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[char]!);

type PackageInfo = {
  code: string; agency: string | null; test: boolean; service: string; piece: number; pieces: number;
  contents: string | null; weightLb: number | null; trackingCode: string | null; status: string | null;
};

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(token)) {
    return new Response("Paquete no disponible.", { status: 404, headers });
  }
  const { data, error } = await supabaseAdmin.rpc("read_billing_folio_package", { p_token: token });
  if (error) return new Response("Ficha temporalmente no disponible.", { status: 503, headers });
  if (!data) return new Response("Paquete no disponible.", { status: 404, headers });
  const item = data as PackageInfo;
  const agency = item.agency || "Envío";
  const rows = [
    ["Servicio", item.service],
    ["Caja", `${item.piece} de ${item.pieces}`],
    item.weightLb ? ["Peso", `${Number(item.weightLb)} lb`] : null,
    item.status ? ["Estado", getShippingStatusLabel(item.status)] : null,
  ].filter((row): row is string[] => Boolean(row));
  const tracking = item.trackingCode
    ? `<p><a href="/rastrear/${encodeURIComponent(item.trackingCode)}">Rastrear envío ${escape(item.trackingCode)}</a></p>` : "";

  return new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Paquete · ${escape(agency)}</title><style>
body{font:1rem/1.55 system-ui;margin:0;background:#f3f6fa;color:#112741}main{max-width:38rem;margin:2rem auto;padding:1.5rem;background:#fff;border-radius:1rem}
h1{overflow-wrap:anywhere;font-family:ui-monospace,monospace;font-size:1.4rem}p{white-space:pre-wrap;overflow-wrap:anywhere}
dl{display:grid;grid-template-columns:auto 1fr;gap:.25rem 1rem}dt{color:#5b6b80}dd{margin:0;font-weight:600}a{color:#047857;font-weight:700}
</style><main><strong>${escape(agency)} · ${item.test ? "Paquete de prueba" : "Ficha del paquete"}</strong>
<h1>${escape(item.code)}</h1><dl>${rows.map(([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`).join("")}</dl>
<h2>Contenido</h2><p>${escape(item.contents || "Contenido no registrado.")}</p>${tracking}</main></html>`, { headers });
}
