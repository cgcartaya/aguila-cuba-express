import { Package } from "lucide-react";
import type { XpressRate } from "@/lib/shipping/xpress-quote";
import { boxes as fallbackBoxes } from "./content";
import styles from "./xpress.module.css";

export default function XpressSpecialServices({ rates = [] }: { rates?: XpressRate[] }) {
  const live = rates.filter((rate) => rate.mode === "cajas" && Number.isFinite(rate.basePrice))
    .map((rate) => ({ size: rate.label.replace(/^Caja\s+/i, ""), price: `$${Number.isInteger(rate.basePrice) ? rate.basePrice : rate.basePrice.toFixed(2)}` }));
  const boxes = live.length ? live : fallbackBoxes;
  return (
    <section id="cajas" className={`${styles.block} ${styles.reveal}`}>
      <h2>Cajas marítimas de precio fijo</h2>
      <p>Incluye preparación y empaque. Consulta la disponibilidad y el cargo de entrega para tu municipio.</p>
      <ul className={styles.boxes}>{boxes.map(({ size, price }) => <li key={size}><Package aria-hidden /><span>{size}</span><strong>{price}</strong></li>)}</ul>
    </section>
  );
}
