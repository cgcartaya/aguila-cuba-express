"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

// Nombre y dirección por partes (como los piden los proveedores, p. ej. SolvedCargo).
// Son opcionales: al llenarlos se arma el "Nombre completo" y la "Dirección" de siempre,
// que siguen siendo los campos que usa todo el sistema.

export type NameParts = { first?: string; middle?: string; last?: string; second_last?: string };
export type AddressParts = {
  street?: string; number?: string; between?: string; and?: string;
  neighborhood?: string; apartment?: string; floor?: string;
};
export type ContactParts = { name: NameParts; address: AddressParts };
export type ContactKind = "customer" | "recipient";

const EMPTY: ContactParts = { name: {}, address: {} };
const clean = (value?: string) => (value ?? "").replace(/\s+/g, " ").trim();

export function composeName(parts: NameParts) {
  return [parts.first, parts.middle, parts.last, parts.second_last].map(clean).filter(Boolean).join(" ").toUpperCase();
}

/** "CALLE 164 # 5 e/ 5TA y 17A, Apto. 2, Piso 3, Rpto. NAUTICO" */
export function composeAddress(parts: AddressParts) {
  const street = clean(parts.street);
  if (!street) return "";
  let text = street;
  if (clean(parts.number)) text += ` # ${clean(parts.number)}`;
  if (clean(parts.between)) text += ` e/ ${clean(parts.between)}${clean(parts.and) ? ` y ${clean(parts.and)}` : ""}`;
  if (clean(parts.apartment)) text += `, Apto. ${clean(parts.apartment)}`;
  if (clean(parts.floor)) text += `, Piso ${clean(parts.floor)}`;
  if (clean(parts.neighborhood)) text += `, Rpto. ${clean(parts.neighborhood)}`;
  return text.toUpperCase();
}

export function hasParts(parts: ContactParts) {
  return Object.values(parts.name).some(value => clean(value)) || Object.values(parts.address).some(value => clean(value));
}

/** Carga las partes de un contacto existente y las guarda después de guardarlo. */
export function useContactParts(storeId: string | null | undefined, kind: ContactKind, id: string | null | undefined) {
  // Al cambiar de contacto se vuelve a empezar vacío (ajuste de estado en el render, sin efecto).
  const key = `${storeId ?? ""}:${kind}:${id ?? ""}`;
  const [state, setState] = useState({ key, parts: EMPTY, loaded: EMPTY });
  if (state.key !== key) setState({ key, parts: EMPTY, loaded: EMPTY });

  useEffect(() => {
    let active = true;
    if (!storeId || !id) return;
    void supabase.rpc("get_shipping_contact_parts", { p_store: storeId, p_kind: kind, p_id: id }).then(({ data }) => {
      if (!active || !data) return;
      const value = data as { nameParts?: NameParts | null; addressParts?: AddressParts | null };
      const next = { name: value.nameParts ?? {}, address: value.addressParts ?? {} };
      setState({ key, parts: next, loaded: next });
    });
    return () => { active = false; };
  }, [storeId, kind, id, key]);

  const setParts = (parts: ContactParts) => setState(current => ({ ...current, parts }));

  /** Guarda las partes del contacto recién guardado. No falla el guardado principal: devuelve el error. */
  async function save(savedId: string) {
    if (!storeId || !savedId) return null;
    if (!hasParts(state.parts) && !hasParts(state.loaded)) return null;
    const { error } = await supabase.rpc("set_shipping_contact_parts", {
      p_store: storeId, p_kind: kind, p_id: savedId, p_name_parts: state.parts.name, p_address_parts: state.parts.address,
    });
    if (!error) setState(current => ({ ...current, loaded: current.parts }));
    return error?.message ?? null;
  }

  return { parts: state.parts, setParts, save };
}

const inputClass = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold uppercase";
const labelClass = "block text-xs font-bold text-slate-600";

/**
 * Campos por partes. onComposed recibe el nombre y la dirección armados para que el
 * formulario actualice "Nombre completo" y "Dirección" (solo si hay partes llenas).
 */
export default function ContactPartsFields({ value, onChange, onComposed, withAddress, className = "" }: {
  value: ContactParts;
  onChange: (parts: ContactParts) => void;
  onComposed?: (composed: { name: string; address: string }) => void;
  withAddress: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const filled = hasParts(value);

  function update(next: ContactParts) {
    onChange(next);
    onComposed?.({ name: composeName(next.name), address: withAddress ? composeAddress(next.address) : "" });
  }
  const setName = (key: keyof NameParts, text: string) => update({ ...value, name: { ...value.name, [key]: text } });
  const setAddress = (key: keyof AddressParts, text: string) => update({ ...value, address: { ...value.address, [key]: text } });

  const nameFields: [keyof NameParts, string][] = [["first", "Primer nombre"], ["middle", "Segundo nombre"], ["last", "Primer apellido"], ["second_last", "Segundo apellido"]];
  const addressFields: [keyof AddressParts, string][] = [["street", "Calle"], ["number", "Número"], ["between", "Entre calle"], ["and", "Y calle"],
    ["neighborhood", "Reparto"], ["apartment", "Apartamento"], ["floor", "Piso"]];

  return <div className={"rounded-xl border border-slate-200 bg-slate-50/70 " + className}>
    <button type="button" onClick={() => setOpen(current => !current)} aria-expanded={open || filled}
      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-bold text-slate-700">
      <span>{withAddress ? "Nombre y dirección por partes" : "Nombre por partes"}
        <span className="ml-1 font-normal text-slate-500">(opcional · lo piden algunos proveedores)</span></span>
      <ChevronDown size={16} aria-hidden="true" className={"transition-transform " + (open || filled ? "rotate-180" : "")} />
    </button>
    {(open || filled) && <div className="space-y-3 border-t border-slate-200 px-3 py-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {nameFields.map(([key, text]) => <label key={key} className={labelClass}>{text}
          <input className={inputClass} value={value.name[key] ?? ""} onChange={event => setName(key, event.target.value)} /></label>)}
      </div>
      {withAddress && <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {addressFields.map(([key, text]) => <label key={key} className={labelClass + (key === "street" ? " sm:col-span-2" : "")}>{text}
          <input className={inputClass} value={value.address[key] ?? ""} onChange={event => setAddress(key, event.target.value)} /></label>)}
      </div>}
      <p className="text-xs text-slate-500">Al llenarlos se completan solos el nombre completo{withAddress ? " y la dirección" : ""}.</p>
    </div>}
  </div>;
}
