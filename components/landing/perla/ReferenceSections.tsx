"use client";
import { Check, Layers3, ShoppingCart } from "lucide-react";
import { buildWhatsAppUrl } from "@/components/perla/links";
import type { PerlaClient } from "@/lib/services/perla-showcase";
import ClientOrbit from "./ClientOrbit";
import s from "./reference-sections.module.css";

function Waves() {
  return <svg className={s.waves} viewBox="0 0 1440 300" preserveAspectRatio="none" aria-hidden="true"><path fill="#1960e8" d="M0 130C80 150 100 280 380 300H0Z" /><path fill="#1044ad" d="M0 210C90 200 160 290 380 300H0Z" /><path fill="#02c8c7" d="M1440 60C1310 100 1360 230 1190 255S1040 270 930 300H1440Z" /><path fill="#009fb7" d="M1440 120C1320 190 1390 230 1180 300H1440Z" /><path fill="#087a9d" d="M1440 225C1350 220 1320 280 1260 300H1440Z" /></svg>;
}

const plans = [
  {
    name: "Plan Básico",
    description: "Para empezar a vender online",
    icon: ShoppingCart,
    price: "$40",
    period: "/mes",
    features: [
      "Landing page con tu marca y dominio",
      "Tienda online con catálogo, carrito e inventario",
      "Panel de pedidos",
      "Acompañamiento en la configuración",
    ],
    note: "¿Solo necesitas una? Landing o tienda por $20/mes cada una.",
    cta: "Empezar con el Básico",
    message: "Hola, me interesa el Plan Básico de Perla Marketplace ($40/mes).",
  },
  {
    name: "Plan Pro",
    description: "Para tiendas grandes y agencias de envío",
    icon: Layers3,
    price: "A medida",
    period: "",
    features: [
      "Todo lo del Plan Básico",
      "Envíos y remesas: cotizaciones, facturas y rastreo",
      "ShareApp para gestores y control de costos",
      "Precio por comisión sobre ventas o por factura emitida",
    ],
    note: "Acordamos la comisión contigo antes de activar.",
    cta: "Cotizar Plan Pro",
    message: "Hola, me interesa el Plan Pro de Perla Marketplace para mi negocio.",
  },
];

export function ClientsAndPlans({ clients }: { clients: PerlaClient[] }) {
  return <>
    <ClientOrbit clients={clients} />
    <section id="planes" className={s.plansSection}><Waves /><div className={s.planContainer}>
      <div className={s.plansHeading}><p>PLANES</p><h2>Precios claros. Sin sorpresas.</h2><span>Empieza con lo básico y crece cuando tu negocio lo necesite.</span></div>
      <div className={`${s.planGrid} ${s.planGridTwo}`}>{plans.map(plan => <article className={s.planCard} key={plan.name}>
        <div className={s.planTop}><span><plan.icon size={31} aria-hidden="true" /></span><div><h3>{plan.name}</h3><p>{plan.description}</p></div></div>
        <strong className={s.planPrice}>{plan.price}{plan.period && <small>{plan.period}</small>}</strong>
        <ul className={s.planFeatures}>{plan.features.map(feature => <li key={feature}><Check size={16} aria-hidden="true" />{feature}</li>)}</ul>
        <p className={s.planCardNote}>{plan.note}</p>
        <a href={buildWhatsAppUrl(plan.message)} target="_blank" rel="noopener noreferrer">{plan.cta}</a>
      </article>)}</div>
      <p className={s.planNote}>Precios en dólares estadounidenses (USD).</p>
    </div></section>
  </>;
}
