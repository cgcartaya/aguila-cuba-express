"use client";

import { useEffect, useState } from "react";
import { listPhysicalProducts, type PhysicalStoreProduct } from "@/lib/services/physical-store-products";
import { productsTotal, type PhysicalProductLine } from "@/lib/shipping/remittance-delivery";

type Props = {
  storeId: string;
  tracksStock: boolean;
  luxuryStock?: boolean;
  isXpress?: boolean;
  value: PhysicalProductLine[];
  onUseWeight?: (weight: number) => void;
  onChange: (value: PhysicalProductLine[]) => void;
};

export default function PhysicalProductsEditor({ storeId, tracksStock, luxuryStock = false, isXpress = false, value, onChange, onUseWeight }: Props) {
  const [products, setProducts] = useState<PhysicalStoreProduct[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    listPhysicalProducts(storeId, true, tracksStock).then(rows => {
      if (active) setProducts(rows);
    }).catch(cause => {
      if (active) setError(cause.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [storeId, tracksStock]);

  const matches = products.filter(product => [product.name, product.category, product.description].some(field => field?.toLowerCase().includes(search.trim().toLowerCase())));

  const weight = Math.round(value.reduce((sum, item) => sum + item.quantity * (item.weight_lb ?? 0), 0) * 100) / 100;
  const completeWeight = value.every(item => Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 999 && Number(item.weight_lb) > 0);

  return <div className="space-y-3">
    <p className="text-sm text-slate-600">{luxuryStock ? "Las existencias se descuentan al guardar el folio. Si agregas los productos a un envío, registra el peso total del paquete."
      : isXpress ? "Los productos se suman a la factura y las existencias se descuentan al guardar. Si el envío se cobra por libra, registra el peso total del paquete."
      : tracksStock ? "Productos que se compran en la agencia de Hialeah y se colocan dentro del paquete. Pesa el paquete completo y registra el peso arriba." : "El peso del catálogo es por unidad. Si envías un paquete, registra por separado el peso total del paquete."}</p>
    <label className="block text-sm font-semibold">{tracksStock && !luxuryStock && !isXpress ? "Buscar producto de Hialeah" : "Buscar producto de la tienda física"}
      <input type="search" value={search} onChange={event => setSearch(event.target.value)} className="mt-1 w-full rounded-xl border p-3" />
    </label>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {loading && <p>Cargando productos…</p>}
    {!loading && !error && !matches.length && <p className="text-sm text-slate-600">No hay productos disponibles que coincidan.</p>}
    <div className="max-h-56 space-y-2 overflow-y-auto">
      {matches.map(product => <div key={product.id} className="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm">
        <div><strong>{product.name}</strong><p>${product.price?.toFixed(2)} USD{tracksStock ? ` · ${product.stock} disponibles` : ` · ${product.weight_lb ?? "Peso pendiente"}${product.weight_lb ? " lb" : ""}`}</p></div>
        <button type="button" className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={value.some(item => item.product_id === product.id)}
          onClick={() => {
            if (product.price !== null) onChange([...value, { product_id: product.id, name: product.name, quantity: 1, unit_price: product.price, weight_lb: product.weight_lb }]);
          }}>Añadir</button>
      </div>)}
    </div>
    {value.map(item => <div key={item.product_id} className="flex flex-wrap items-center gap-3 border-t pt-3 text-sm">
      <strong className="flex-1">{item.name}{item.weight_lb != null && <span className="block text-xs font-normal">{item.weight_lb} lb por unidad</span>}</strong>
      <label>Cantidad <input type="number" min={1} max={999} step={1} value={item.quantity || ""} className="w-20 rounded-lg border p-2"
        onChange={event => onChange(value.map(row => row.product_id === item.product_id ? { ...row, quantity: Number(event.target.value) } : row))} /></label>
      <span>${(item.quantity * item.unit_price).toFixed(2)}</span>
      <button type="button" className="px-2 py-2 text-red-700" onClick={() => onChange(value.filter(row => row.product_id !== item.product_id))}>Quitar</button>
    </div>)}
    {onUseWeight && value.length > 0 && <div className="flex flex-wrap items-center gap-3 text-sm">
      <p>{completeWeight ? `Peso de los productos: ${weight.toFixed(2)} lb` : "Hay productos con peso o cantidad pendiente. Introduce el peso total del paquete manualmente."}</p>
      {completeWeight && weight > 0 && <button type="button" className="rounded-lg border px-3 py-2 font-bold"
        onClick={() => onUseWeight(weight)}>Usar peso de los productos</button>}
    </div>}
    <p className="font-bold">Subtotal tienda física: ${productsTotal(value).toFixed(2)} USD</p>
  </div>;
}
