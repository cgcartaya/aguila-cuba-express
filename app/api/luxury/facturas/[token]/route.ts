import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { folioDocumentLogo, folioDocumentNumber, folioDocumentPrefix, folioDocumentUrl, folioIssuer, folioIssuerNeedsSettings, type FolioDocument } from "@/lib/luxury/folio-document";
import { createLuxuryFolioPdf } from "@/lib/luxury/folio-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
};

const logos = new Map<string, Promise<Buffer>>();
function legacyLogo(path: string) {
  const cached = logos.get(path);
  if (cached) return cached;
  const logo = readFile(join(process.cwd(), "public", path))
    .then(data => sharp(data).resize(480).png().toBuffer())
    .catch(error => { logos.delete(path); throw error; });
  logos.set(path, logo);
  return logo;
}

async function issuerLogo(path: string, storeId: string) {
  // Logo uploads use this bucket and the issuer's own directory.
  const storage = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!);
  const url = new URL(path, storage);
  if (url.origin !== storage.origin || url.username || url.password ||
    !url.pathname.startsWith(`/storage/v1/object/public/store-logos/${storeId}/`)) return null;
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!response.ok || !response.body) return null;

  const limit = 5 * 1024 * 1024;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return sharp(Buffer.concat(chunks), { limitInputPixels: 25_000_000 }).resize(480).png().toBuffer();
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const unavailable = () => new Response("Factura no disponible.", { status: 404, headers: privateHeaders });
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(token)) return unavailable();
  try {
    const { data, error } = await supabaseAdmin.rpc("read_luxury_folio_document", { p_token: token });
    if (error) throw new Error(error.message);
    if (!data) return unavailable();
    const { store_id: storeId } = data as { store_id?: string };
    if (!storeId) throw new Error("Falta la tienda emisora.");
    const { data: store, error: storeError } = await supabaseAdmin.from("stores")
      .select("id,name,slug,domain,subdomain,logo_url,primary_color,secondary_color,parent_store_id")
      .eq("id", storeId).eq("is_active", true).maybeSingle();
    if (storeError) throw new Error(storeError.message);
    if (!store) return unavailable();

    const contact = !folioIssuerNeedsSettings(store) ? null : await supabaseAdmin.from("storefront_settings")
      .select("phone,whatsapp,email,address,city").eq("store_id", storeId).maybeSingle();
    if (contact?.error) throw new Error(contact.error.message);

    const invoice = { ...data as FolioDocument, ...folioIssuer(store, contact?.data) };
    const logoPath = folioDocumentLogo(invoice);
    // Logos propios de la app (WF, Luxury) viven en /public; los subidos por la agencia, en Storage.
    const logo = !logoPath ? null : invoice.issuer && !logoPath.startsWith("/")
      ? await issuerLogo(logoPath, storeId).catch(() => null)
      : await legacyLogo(logoPath);
    const pdf = await createLuxuryFolioPdf(invoice, logo, folioDocumentUrl(token, invoice));
    const disposition = new URL(request.url).searchParams.get("descargar") === "1" ? "attachment" : "inline";
    return new Response(pdf, {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${folioDocumentPrefix(invoice)}-folio-${folioDocumentNumber(invoice.folio)}.pdf"`,
      },
    });
  } catch {
    return new Response("La factura no está disponible temporalmente.", { status: 503, headers: privateHeaders });
  }
}
