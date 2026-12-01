import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { folioDocumentNumber, folioDocumentUrl, luxuryFolioLogo, wfFolioLogo, type FolioDocument } from "@/lib/luxury/folio-document";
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
function invoiceLogo(agency: FolioDocument["agency"]) {
  const path = agency === "wf-cago" ? wfFolioLogo : luxuryFolioLogo;
  const cached = logos.get(path);
  if (cached) return cached;
  const logo = readFile(join(process.cwd(), "public", path))
    .then(data => sharp(data).resize(480).png().toBuffer())
    .catch(error => { logos.delete(path); throw error; });
  logos.set(path, logo);
  return logo;
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const unavailable = () => new Response("Factura no disponible.", { status: 404, headers: privateHeaders });
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(token)) return unavailable();
  try {
    const { data, error } = await supabaseAdmin.rpc("read_luxury_folio_document", { p_token: token });
    if (error) throw new Error(error.message);
    if (!data) return unavailable();
    const invoice = data as FolioDocument;
    const pdf = await createLuxuryFolioPdf(invoice, await invoiceLogo(invoice.agency), folioDocumentUrl(token, invoice.agency));
    const disposition = new URL(request.url).searchParams.get("descargar") === "1" ? "attachment" : "inline";
    return new Response(pdf, {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${invoice.agency ?? "luxury"}-folio-${folioDocumentNumber(invoice.folio)}.pdf"`,
      },
    });
  } catch {
    return new Response("La factura no está disponible temporalmente.", { status: 503, headers: privateHeaders });
  }
}
