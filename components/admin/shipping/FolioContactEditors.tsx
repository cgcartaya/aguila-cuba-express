"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Pencil, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { updateLuxuryDirectoryCustomer, updateLuxuryDirectoryRecipient } from "@/lib/services/shipping-customers";
import type { ShippingCustomer, ShippingRecipient } from "@/lib/shipping/customer-types";
import type { ShippingCountry, ShippingLocation, ShippingMunicipality, ShippingProvince } from "@/lib/shipping/types";
import ContactPartsFields, { useContactParts, withAddressFrom, withNameFrom } from "./ContactPartsFields";

// Editores en línea para Facturación: corrigen al cliente o al destinatario
// sin salir del folio en curso. Usan los RPC del directorio compartido
// (update_luxury_directory_*), los mismos que usa la ficha del cliente.

const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold";
const label = "block text-sm font-bold text-slate-700";
const primary = "inline-flex items-center gap-2 rounded-xl bg-[#061b3a] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40";

function digits(value: string) {
  return String(value || "").replace(/\D/g, "").slice(0, 15);
}

function Shell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="space-y-4 rounded-2xl border border-blue-200 bg-blue-50/60 p-4">
    <div className="flex items-center justify-between gap-3">
      <h3 className="inline-flex items-center gap-2 font-extrabold text-slate-950"><Pencil size={16} aria-hidden="true" />{title}</h3>
      <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg bg-white p-2 text-slate-500"><X size={16} /></button>
    </div>
    {children}
  </div>;
}

export function FolioCustomerEditor({ storeId, customer, onSaved, onClose }: {
  storeId: string;
  customer: ShippingCustomer;
  onSaved: (customer: ShippingCustomer) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    identity_document: customer.identity_document || "",
    name: customer.name || "",
    phone: customer.phone || "",
    birth_date: customer.birth_date || "",
    email: customer.email || "",
    address: customer.address || "",
    notes: customer.notes || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof form, value: string) => setForm(current => ({ ...current, [key]: value }));
  const parts = useContactParts(storeId, "customer", customer.id);

  async function save() {
    if (!form.name.trim() || !digits(form.phone)) return setError("El nombre y el teléfono son obligatorios.");
    setSaving(true);
    setError("");
    const { data, error: cause } = await updateLuxuryDirectoryCustomer({
      id: customer.id, store_id: storeId, name: form.name.trim(), phone: digits(form.phone),
      birth_date: form.birth_date || null, identity_document: form.identity_document,
      email: form.email, address: form.address, notes: form.notes,
    });
    if (cause || !data) { setSaving(false); return setError(cause?.message || "No se pudo guardar el cliente."); }
    const partsError = await parts.save(customer.id, { name: form.name });
    setSaving(false);
    if (partsError) return setError(`Se guardó el cliente, pero no el nombre por partes: ${partsError}`);
    onSaved({ ...customer, ...data });
  }

  return <Shell title={`Editar cliente ${customer.customer_code}`} onClose={onClose}>
    <div className="grid gap-3 md:grid-cols-2">
      <label className={label}>Nombre completo<input className={input} value={form.name}
        onChange={e => { set("name", e.target.value); parts.setParts(withNameFrom(parts.parts, e.target.value)); }} /></label>
      <label className={label}>Teléfono<input className={input} inputMode="numeric" value={form.phone} onChange={e => set("phone", digits(e.target.value))} /></label>
      <ContactPartsFields className="md:col-span-2" withAddress={false} value={parts.parts} onChange={parts.setParts} current={{ name: form.name }}
        onComposed={({ name }) => { if (name) set("name", name); }} />
      <label className={label}>ID del cliente (opcional)<input className={input} maxLength={50} value={form.identity_document}
        onChange={e => set("identity_document", e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase())} /></label>
      <label className={label}>Fecha de nacimiento<input className={input} type="date" value={form.birth_date} onChange={e => set("birth_date", e.target.value)} /></label>
      <label className={label}>Correo<input className={input} type="email" value={form.email} onChange={e => set("email", e.target.value)} /></label>
      <label className={label}>Dirección en Estados Unidos<input className={input} value={form.address} onChange={e => set("address", e.target.value)} /></label>
      <label className={label + " md:col-span-2"}>Notas<textarea className={input + " min-h-20"} value={form.notes} onChange={e => set("notes", e.target.value)} /></label>
    </div>
    {error && <p role="alert" className="text-sm font-bold text-red-700">{error}</p>}
    <button type="button" className={primary} disabled={saving} onClick={() => void save()}>
      {saving && <Loader2 size={16} className="animate-spin" />}Guardar cliente
    </button>
  </Shell>;
}

type Geography = {
  countries: ShippingCountry[];
  provinces: ShippingProvince[];
  municipalities: ShippingMunicipality[];
  locations: ShippingLocation[];
};

export function FolioRecipientEditor({ storeId, customerId, recipientId, geography, onSaved, onClose }: {
  storeId: string;
  customerId: string;
  recipientId: string;
  geography: Geography;
  onSaved: (recipient: ShippingRecipient) => void;
  onClose: () => void;
}) {
  const [original, setOriginal] = useState<ShippingRecipient | null>(null);
  const [form, setForm] = useState({
    name: "", phone: "", phone_alt: "", identity_card: "", relationship: "", address: "", notes: "",
    country_id: "", province_id: "", municipality_id: "", shipping_location_id: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof form, value: string) => setForm(current => ({ ...current, [key]: value }));
  const parts = useContactParts(storeId, "recipient", recipientId);

  useEffect(() => {
    let active = true;
    void (async () => {
      const [{ data, error: cause }, link] = await Promise.all([
        supabase.from("shipping_recipients").select("*").eq("store_id", storeId).eq("id", recipientId).maybeSingle<ShippingRecipient>(),
        supabase.from("shipping_customer_recipients").select("relationship").eq("store_id", storeId)
          .eq("customer_id", customerId).eq("recipient_id", recipientId).maybeSingle<{ relationship: string | null }>(),
      ]);
      if (!active) return;
      setLoading(false);
      if (cause || !data) return setError(cause?.message || "No se pudo cargar el destinatario.");
      setOriginal(data);
      setForm({
        name: data.name || "", phone: data.phone || "", phone_alt: data.phone_alt || "", identity_card: data.identity_card || "",
        relationship: link.data?.relationship || data.relationship || "", address: data.address || "", notes: data.notes || "",
        country_id: data.country_id || "", province_id: data.province_id || "",
        municipality_id: data.municipality_id || "", shipping_location_id: data.shipping_location_id || "",
      });
    })();
    return () => { active = false; };
  }, [storeId, customerId, recipientId]);

  const provinces = useMemo(() => geography.provinces.filter(item => item.is_active && (!form.country_id || item.country_id === form.country_id)), [geography.provinces, form.country_id]);
  const municipalities = useMemo(() => geography.municipalities.filter(item => item.is_active && (!form.province_id || item.province_id === form.province_id)), [geography.municipalities, form.province_id]);
  const locations = useMemo(() => geography.locations.filter(item => item.is_active && (!form.municipality_id || item.municipality_id === form.municipality_id)), [geography.locations, form.municipality_id]);

  async function save() {
    if (!original) return;
    if (!form.name.trim() || !digits(form.phone) || !form.address.trim())
      return setError("Nombre, teléfono y dirección son obligatorios.");
    setSaving(true);
    setError("");
    const sameGeography = original.country_id === (form.country_id || null) && original.province_id === (form.province_id || null)
      && original.municipality_id === (form.municipality_id || null) && original.shipping_location_id === (form.shipping_location_id || null);
    const location = geography.locations.find(item => item.id === form.shipping_location_id);
    const { data, error: cause } = await updateLuxuryDirectoryRecipient({
      id: original.id, store_id: storeId, customer_id: customerId,
      name: form.name.trim(), phone: digits(form.phone), address: form.address.trim(),
      identity_card: form.identity_card, relationship: form.relationship, notes: form.notes,
      country_id: form.country_id || null, province_id: form.province_id || null,
      municipality_id: form.municipality_id || null, shipping_location_id: form.shipping_location_id || null,
      legacy_location: sameGeography ? original.legacy_location || "" : location?.legacy_code || "",
      is_favorite: original.is_favorite,
    });
    if (cause || !data) { setSaving(false); return setError(cause?.message || "No se pudo guardar el destinatario."); }
    const phoneAlt = digits(form.phone_alt) || null;
    if (phoneAlt !== (original.phone_alt || null)) {
      const alt = await supabase.from("shipping_recipients").update({ phone_alt: phoneAlt }).eq("store_id", storeId).eq("id", original.id);
      if (alt.error) { setSaving(false); return setError(`Se guardó el destinatario, pero no el teléfono alternativo: ${alt.error.message}`); }
    }
    const partsError = await parts.save(original.id, { name: form.name, address: form.address,
      province: geography.provinces.find(item => item.id === form.province_id)?.name,
      municipality: geography.municipalities.find(item => item.id === form.municipality_id)?.name });
    setSaving(false);
    if (partsError) return setError(`Se guardó el destinatario, pero no el nombre y la dirección por partes: ${partsError}`);
    onSaved({ ...original, ...data, phone_alt: phoneAlt });
  }

  const place = {
    province: geography.provinces.find(item => item.id === form.province_id)?.name,
    municipality: geography.municipalities.find(item => item.id === form.municipality_id)?.name,
  };

  return <Shell title="Editar destinatario" onClose={onClose}>
    {loading ? <p className="text-sm text-slate-600">Cargando destinatario…</p> : original && <>
      <p className="text-xs text-slate-600">Los datos de contacto se actualizan para todos los clientes vinculados a este destinatario.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <label className={label}>Nombre completo<input className={input} value={form.name}
          onChange={e => { set("name", e.target.value); parts.setParts(withNameFrom(parts.parts, e.target.value)); }} /></label>
        <label className={label}>Teléfono<input className={input} inputMode="numeric" value={form.phone} onChange={e => set("phone", digits(e.target.value))} /></label>
        <label className={label}>Teléfono alternativo (opcional)<input className={input} inputMode="numeric" value={form.phone_alt}
          onChange={e => set("phone_alt", digits(e.target.value))} /></label>
        <ContactPartsFields className="md:col-span-2" withAddress value={parts.parts} onChange={parts.setParts}
          current={{ name: form.name, address: form.address,
            province: geography.provinces.find(item => item.id === form.province_id)?.name,
            municipality: geography.municipalities.find(item => item.id === form.municipality_id)?.name }}
          onComposed={({ name, address }) => setForm(current => ({ ...current, name: name || current.name, address: address || current.address }))} />
        <label className={label}>Carnet de identidad<input className={input} value={form.identity_card} onChange={e => set("identity_card", e.target.value.replace(/\s/g, ""))} /></label>
        <label className={label}>Relación con el cliente<input className={input} value={form.relationship} onChange={e => set("relationship", e.target.value)} /></label>
        <label className={label}>País<select className={input} value={form.country_id} onChange={e => setForm(c => ({ ...c, country_id: e.target.value, province_id: "", municipality_id: "", shipping_location_id: "" }))}>
          <option value="">Seleccionar</option>{geography.countries.filter(x => x.is_active).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className={label}>Provincia<select className={input} value={form.province_id} onChange={e => setForm(c => ({ ...c, province_id: e.target.value, municipality_id: "", shipping_location_id: "" }))}>
          <option value="">Seleccionar</option>{provinces.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className={label}>Municipio<select className={input} value={form.municipality_id} onChange={e => setForm(c => ({ ...c, municipality_id: e.target.value, shipping_location_id: "" }))}>
          <option value="">Seleccionar</option>{municipalities.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className={label}>Lugar<select className={input} value={form.shipping_location_id} onChange={e => set("shipping_location_id", e.target.value)}>
          <option value="">Seleccionar</option>{locations.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className={label + " md:col-span-2"}>Dirección completa<textarea className={input + " min-h-20"} value={form.address}
          onChange={e => { set("address", e.target.value); parts.setParts(withAddressFrom(parts.parts, e.target.value, place)); }} /></label>
      </div>
    </>}
    {error && <p role="alert" className="text-sm font-bold text-red-700">{error}</p>}
    {original && <button type="button" className={primary} disabled={saving} onClick={() => void save()}>
      {saving && <Loader2 size={16} className="animate-spin" />}Guardar destinatario
    </button>}
  </Shell>;
}
