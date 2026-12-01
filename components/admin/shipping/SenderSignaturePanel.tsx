"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { SenderSignature, SignatureSnapshot } from "@/lib/shipping/sender-signature";
import SignatureDocument, { SignatureInk } from "@/components/shipping/signature/SignatureDocument";

const endpoint = "/api/admin/shipping/sender-signature";
const dateFormat = new Intl.DateTimeFormat("es-US", { dateStyle: "medium", timeStyle: "short" });

type SignatureStatus = { enabled: boolean; history: SenderSignature[]; current: SignatureSnapshot; checkedAt: number };

async function headers() {
  const { data } = await supabase.auth.getSession();
  return { Authorization: `Bearer ${data.session?.access_token || ""}`, "Content-Type": "application/json" };
}

async function getStatus(storeId: string, shipmentId: string, signal?: AbortSignal): Promise<SignatureStatus | undefined> {
  const query = new URLSearchParams({ storeId, shipmentId });
  const response = await fetch(`${endpoint}?${query}`, { headers: await headers(), signal });
  if (response.status === 403) return;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "No se pudieron consultar las firmas.");
  return result;
}

export default function SenderSignaturePanel({ storeId, shipmentId }: { storeId: string; shipmentId: string }) {
  const [status, setStatus] = useState<SignatureStatus>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<{ url: string; channel: "counter" | "link" }>();
  const [copied, setCopied] = useState(false);

  const refresh = useCallback((signal?: AbortSignal) =>
    getStatus(storeId, shipmentId, signal).then(result => {
      if (!signal?.aborted) setStatus(result);
    }).catch(cause => {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "No se pudieron consultar las firmas.");
    }), [storeId, shipmentId]);

  useEffect(() => {
    const controller = new AbortController();
    const onFocus = () => void refresh(controller.signal);
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => {
      controller.abort();
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  async function issue(channel: "counter" | "link") {
    if (busy) return;
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: await headers(), body: JSON.stringify({ storeId, shipmentId, channel }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo preparar la firma.");
      setInvite({ url: new URL(result.path, window.location.origin).href, channel });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo preparar la firma.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.url);
      setCopied(true);
    } catch {
      setError("Selecciona y copia el enlace desde el campo.");
    }
  }

  const signed = status?.history.filter(row => row.signed_at) || [];
  const current = JSON.stringify(status?.current);
  const currentSigned = signed.some(row => JSON.stringify(row.snapshot) === current);
  const pending = status?.history.some(row => !row.signed_at && !row.revoked_at
    && new Date(row.expires_at).getTime() > status.checkedAt && JSON.stringify(row.snapshot) === current);
  if (!error && !status?.enabled && !signed.length) return null;

  return <section className="invoice-no-print mb-5 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
    <h2 className="text-base font-bold">Firma del remitente</h2>
    {error && <p role="alert" className="text-rose-700">{error}</p>}
    {status && <p className="font-semibold text-slate-700">
      {currentSigned ? "Versión actual firmada" : pending && status.enabled ? "Esperando firma del remitente" : "Versión actual sin firma"}
    </p>}
    {status?.enabled && !currentSigned && <>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void issue("counter")}
          className="rounded-xl border px-3 py-2 font-bold text-blue-800 disabled:opacity-50">Preparar firma en mostrador</button>
        <button type="button" disabled={busy} onClick={() => void issue("link")}
          className="rounded-xl border px-3 py-2 font-bold text-blue-800 disabled:opacity-50">Generar enlace para el cliente</button>
      </div>
      <p className="text-slate-600">El enlace vence en 24 horas. Generar otro reemplaza la solicitud anterior.</p>
      {invite?.channel === "counter" && <a href={invite.url} target="_blank" rel="noopener noreferrer"
        className="inline-block font-bold text-blue-800 underline">Abrir pantalla para el remitente</a>}
      {invite?.channel === "link" && <div className="flex flex-wrap gap-2">
        <input aria-label="Enlace privado para firmar" value={invite.url} readOnly autoComplete="off"
          className="min-w-0 flex-1 rounded-lg border px-3 py-2" onFocus={event => event.target.select()} />
        <button type="button" onClick={() => void copy()} className="rounded-lg bg-blue-700 px-3 py-2 font-bold text-white">
          {copied ? "Copiado" : "Copiar enlace"}
        </button>
      </div>}
    </>}
    {signed.map(row => <details key={row.id} className="rounded-xl border p-3">
      <summary className="cursor-pointer font-semibold">
        {row.signer_name} · {dateFormat.format(new Date(row.signed_at!))} · {row.channel === "counter" ? "Mostrador" : "Enlace al cliente"}
        {JSON.stringify(row.snapshot) !== current && " · Versión anterior"}
      </summary>
      <div className="mt-4 space-y-3">
        <SignatureDocument snapshot={row.snapshot} />
        <p className="text-slate-700">{row.snapshot.statement}</p>
        <svg className="h-28 w-full max-w-sm rounded-lg border" viewBox="0 0 1000 1000" preserveAspectRatio="none"
          role="img" aria-label={`Firma de ${row.signer_name}`}><SignatureInk strokes={row.strokes ?? []} /></svg>
      </div>
    </details>)}
  </section>;
}
