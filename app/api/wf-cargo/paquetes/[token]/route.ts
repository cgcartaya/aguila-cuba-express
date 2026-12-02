import { supabaseAdmin } from "@/lib/supabase-admin";

const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
};

const escape = (text: string) => text.replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(token)) {
    return new Response("Paquete no disponible.", { status: 404, headers });
  }
  const { data, error } = await supabaseAdmin.rpc("read_wf_folio_package_label", { p_token: token });
  if (error) return new Response("Ficha temporalmente no disponible.", { status: 503, headers });
  if (!data) return new Response("Paquete no disponible.", { status: 404, headers });
  const { code, service, contents, test } = data as { code: string; service: string; contents: string; test: boolean };
  return new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Paquete · WF Cargo</title><style>body{font:1rem/1.55 system-ui;margin:0;background:#f3f6fa;color:#112741}main{max-width:38rem;margin:2rem auto;padding:1.5rem;background:white;border-radius:1rem}h1{overflow-wrap:anywhere}p{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<main><strong>WF Cargo · ${test ? "Paquete de prueba" : "Ficha del paquete"}</strong>
<h1>${escape(code)}</h1><p>${escape(service)}</p><h2>Contenido del paquete</h2><p>${escape(contents)}</p></main></html>`, { headers });
}
