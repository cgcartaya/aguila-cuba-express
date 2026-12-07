import { customsDisplay } from "@/lib/billing/packaging";

/**
 * Concepto de un renglón en facturas y comprobantes impresos. Si es un arancel
 * ("Aduana · …"), lo muestra como "ARANCEL ADUANAL" + el artículo (y la cantidad
 * de artículos, si se indicó); cualquier otro renglón sale tal cual.
 */
export default function CustomsConcept({ description, className }: { description?: string | null; className?: string }) {
  const customs = customsDisplay(description);
  if (!customs) return <span className={className}>{description}</span>;
  return <span className={className}>
    <span style={{ display: "block", fontSize: "0.72em", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase" }}>
      Arancel aduanal
    </span>
    <span style={{ display: "block", fontWeight: 700 }}>{customs.article}</span>
    {customs.quantity != null && <span style={{ display: "block", fontSize: "0.85em" }}>
      Cantidad de artículos: {customs.quantity}
    </span>}
  </span>;
}
