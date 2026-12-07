"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { composeAddressParts, parseCubanAddress, splitFullName } from "@/lib/shipping/contact-parts";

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
/** Lo escrito en una línea: si al guardar las partes están vacías, se separan desde aquí. */
export type ContactSource = { name?: string | null; address?: string | null; province?: string | null; municipality?: string | null };

const EMPTY: ContactParts = { name: {}, address: {} };
const clean = (value?: string) => (value ?? "").replace(/\s+/g, " ").trim();

export function composeName(parts: NameParts) {
  return [parts.first, parts.middle, parts.last, parts.second_last].map(clean).filter(Boolean).join(" ").toUpperCase();
}

/** "CALLE 164 # 5 e/ 5TA y 17A, Apto. 2, Piso 3, Rpto. NAUTICO" (sin repetir "ENTRE", "CALLE"…). */
export function composeAddress(parts: AddressParts) {
  return composeAddressParts(parts);
}

/** Escribir el nombre completo arriba reparte el nombre en sus partes (así no se escribe dos veces). */
export function withNameFrom(parts: ContactParts, name: string): ContactParts {
  return { ...parts, name: splitFullName(name) };
}

/** Escribir la dirección completa reparte calle, número, entre calles, reparto… en sus partes. */
export function withAddressFrom(parts: ContactParts, address: string, place?: { province?: string | null; municipality?: string | null }): ContactParts {
  return { ...parts, address: parseCubanAddress(address, place ?? {}) };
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

  /**
   * Guarda las partes del contacto recién guardado. Si se dejaron vacías, se separan solas
   * desde el nombre y la dirección escritos (fallback). No falla el guardado principal: devuelve el error.
   */
  async function save(savedId: string, fallback?: ContactSource) {
    if (!storeId || !savedId) return null;
    let parts = state.parts;
    if (!hasParts(parts) && fallback) {
      parts = {
        name: splitFullName(fallback.name),
        address: kind === "recipient"
          ? parseCubanAddress(fallback.address, { province: fallback.province, municipality: fallback.municipality }) : {},
      };
    }
    if (!hasParts(parts) && !hasParts(state.loaded)) return null;
    const { error } = await supabase.rpc("set_shipping_contact_parts", {
      p_store: storeId, p_kind: kind, p_id: savedId, p_name_parts: parts.name, p_address_parts: parts.address,
    });
    if (!error) setState(current => ({ ...current, parts, loaded: parts }));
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
export default function ContactPartsFields({ value, onChange, onComposed, withAddress, current, defaultOpen = false, className = "" }: {
  value: ContactParts;
  onChange: (parts: ContactParts) => void;
  onComposed?: (composed: { name: string; address: string }) => void;
  withAddress: boolean;
  /** Nombre y dirección ya escritos: el botón "Llenar desde lo que ya está escrito" los separa. */
  current?: ContactSource;
  /** Contacto nuevo: la sección empieza abierta para escribir directamente por partes. */
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const filled = hasParts(value);

  function update(next: ContactParts) {
    onChange(next);
    onComposed?.({ name: composeName(next.name), address: withAddress ? composeAddress(next.address) : "" });
  }
  function fillFromCurrent() {
    if (!current) return;
    // Solo se llenan las partes; el nombre y la dirección escritos no se tocan hasta que se editen las partes.
    onChange({
      name: splitFullName(current.name),
      address: withAddress ? parseCubanAddress(current.address, { province: current.province, municipality: current.municipality }) : {},
    });
  }
  const canFill = Boolean(current && (current.name?.trim() || (withAddress && current.address?.trim())));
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">Se llenan solos al escribir el nombre completo{withAddress ? " y la dirección" : ""}, y al revés: si corriges una parte, se actualiza el completo. No repitas la palabra de la etiqueta (en &quot;Entre calle&quot; va solo &quot;4&quot;).</p>
        {canFill && <button type="button" onClick={fillFromCurrent}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100">
          Llenar desde lo que ya está escrito</button>}
      </div>
    </div>}
  </div>;
}
