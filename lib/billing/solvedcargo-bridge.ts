"use client";

import { useEffect, useState } from "react";

/**
 * Puente con la extensión de Chrome "Perla → SolvedCargo" (carpeta extensions/solvedcargo).
 *
 * La extensión marca <html data-perla-solvedcargo="<versión>"> en el panel y escucha
 * window.postMessage. Cuando la operadora guarda la reserva en SolvedCargo, la
 * extensión devuelve el HAWB por el mismo canal.
 */
export const SOLVEDCARGO_APP = "perla-app";
export const SOLVEDCARGO_EXT = "perla-solvedcargo-ext";

export type SolvedCargoPayload = {
  packageId: string;
  folio: number;
  code: string;
  pieceNumber: number;
  pieceCount: number;
  contents: string | null;
  weightLb: number | null;
  lengthIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  service: string | null;
  providerHawb: string | null;
  provider?: string | null;
  sender: {
    name: string | null; phone: string | null; address: string | null; passport: string | null;
    email?: string | null; birthDate?: string | null; nameParts?: Record<string, string> | null;
  };
  recipient: {
    name: string | null; phone: string | null; address: string | null;
    province: string | null; municipality: string | null; identityCard: string | null;
    nameParts?: Record<string, string> | null; addressParts?: Record<string, string> | null;
  };
};

export type SolvedCargoEvent =
  | { type: "hawb"; packageId: string; hawb: string }
  | { type: "status"; packageId: string; message: string; level: "info" | "error" };

/** Versión de la extensión instalada en este Chrome, o null si no está. */
export function useSolvedCargoExtension(enabled: boolean) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const read = () => setVersion(document.documentElement.dataset.perlaSolvedcargo || null);
    read();
    // La extensión puede marcar la página un instante después de cargar.
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-perla-solvedcargo"] });
    return () => observer.disconnect();
  }, [enabled]);
  return enabled ? version : null;
}

export function sendToSolvedCargo(payload: SolvedCargoPayload) {
  window.postMessage({ source: SOLVEDCARGO_APP, type: "fill", payload }, window.location.origin);
}

/** Escucha los avisos de la extensión (HAWB asignado, errores al llenar). */
export function onSolvedCargoEvent(handler: (event: SolvedCargoEvent) => void) {
  const listener = (message: MessageEvent) => {
    if (message.source !== window || message.origin !== window.location.origin) return;
    const data = message.data as { source?: string } & Partial<SolvedCargoEvent>;
    if (data?.source !== SOLVEDCARGO_EXT || !data.type || !data.packageId) return;
    handler(data as SolvedCargoEvent);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}
