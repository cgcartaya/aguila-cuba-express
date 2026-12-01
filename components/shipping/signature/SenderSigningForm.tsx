"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, PointerEvent } from "react";
import type { SignaturePoint, SignatureSnapshot, SignatureStrokes } from "@/lib/shipping/sender-signature";
import SignatureDocument, { SignatureInk } from "./SignatureDocument";

type Reply = { status: "pending"; snapshot: SignatureSnapshot } | { status: "signed" | "unavailable" | "changed" };

async function submitSignature(body: object, signal?: AbortSignal): Promise<Reply> {
  const response = await fetch("/api/public/shipment-signature", {
    method: "POST", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "No se pudo abrir la solicitud.");
  return result;
}

function pointerLocation(event: PointerEvent<HTMLDivElement>): SignaturePoint {
  const box = event.currentTarget.getBoundingClientRect();
  const normalized = (value: number, offset: number, size: number) =>
    Math.min(1000, Math.max(0, Math.round((value - offset) / size * 1000)));
  return [normalized(event.clientX, box.left, box.width), normalized(event.clientY, box.top, box.height)];
}

export default function SenderSigningForm() {
  const [reply, setReply] = useState<Reply>();
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [strokes, setStrokes] = useState<SignatureStrokes>([]);
  const pointer = useRef<number | null>(null);
  const token = useRef("");

  useEffect(() => {
    const controller = new AbortController();
    token.current = window.location.hash.slice(1);
    submitSignature({ action: "view", token: token.current }, controller.signal)
      .then(setReply).catch(cause => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, []);

  function start(event: PointerEvent<HTMLDivElement>) {
    if (busy || pointer.current !== null || event.button !== 0 || strokes.length >= 24) return;
    pointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointerLocation(event);
    setStrokes(lines => [...lines, [point]]);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== event.pointerId) return;
    const point = pointerLocation(event);
    setStrokes(lines => {
      const last = lines.at(-1);
      if (!last || last.length >= 512 || lines.reduce((sum, line) => sum + line.length, 0) >= 3200) return lines;
      const previous = last.at(-1);
      if (previous && Math.hypot(point[0] - previous[0], point[1] - previous[1]) < 4) return lines;
      return [...lines.slice(0, -1), [...last, point]];
    });
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    setStrokes(lines => lines.filter(line => line.length > 1));
  }

  async function sign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !accepted || !strokes.length || pointer.current !== null) return;
    setBusy(true);
    setError("");
    try {
      setReply(await submitSignature({ action: "sign", token: token.current, name, accepted, strokes }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la firma.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="min-h-screen bg-slate-100 p-4 sm:p-8">
    <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-8">
      <h1 className="text-2xl font-bold text-slate-950">Firma del remitente</h1>
      {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
      {!reply && !error && <p role="status">Cargando factura…</p>}
      {reply?.status === "signed" && <p role="status" className="font-semibold text-emerald-800">La firma de esta solicitud ya está registrada.</p>}
      {reply?.status === "unavailable" && <p>Este enlace venció o dejó de estar disponible. Solicita a la agencia un enlace vigente.</p>}
      {reply?.status === "changed" && <p>La factura cambió. Solicita a la agencia un enlace para firmar la versión actual.</p>}
      {reply?.status === "pending" && <>
        <SignatureDocument snapshot={reply.snapshot} />
        <form onSubmit={sign} className="space-y-4 border-t pt-4">
          <label className="block text-sm font-semibold">Nombre completo del remitente
            <input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" value={name}
              onChange={event => setName(event.target.value)} required minLength={2} maxLength={120} autoComplete="name" disabled={busy} />
          </label>
          <p id="signature-instructions" className="text-sm font-semibold">Firma aquí con el dedo, el ratón o un lápiz digital.</p>
          <div aria-describedby="signature-instructions" className="h-40 touch-none select-none rounded-lg border-2 border-dashed border-slate-400 bg-slate-50 text-slate-950"
            onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
            <svg className="pointer-events-none h-full w-full" viewBox="0 0 1000 1000" preserveAspectRatio="none"
              role="img" aria-label="Trazo de firma"><SignatureInk strokes={strokes} /></svg>
          </div>
          <button type="button" disabled={busy || !strokes.length} onClick={() => setStrokes([])}
            className="text-sm font-bold text-blue-800 disabled:opacity-50">Limpiar firma</button>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" required checked={accepted} disabled={busy} className="mt-1"
              onChange={event => setAccepted(event.target.checked)} />
            {reply.snapshot.statement}
          </label>
          <button disabled={busy || !accepted || !strokes.length}
            className="rounded-xl bg-blue-700 px-4 py-3 font-bold text-white disabled:opacity-50">
            {busy ? "Registrando…" : "Firmar factura"}
          </button>
        </form>
      </>}
    </section>
  </main>;
}
