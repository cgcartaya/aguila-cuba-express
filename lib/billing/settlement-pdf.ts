import { jsPDF } from "jspdf";

// PDF de una liquidación entre agencia principal e hija (se genera en el navegador).

export type SettlementPdfData = {
  parentName: string; childName: string; periodFrom: string | null; periodUntil: string; dueOn: string | null;
  closedAt: string; closedBy: string | null; notes: string | null; statusLabel: string;
  openingCents: number; chargesCents: number; adjustmentsCents: number; paymentsCents: number; closingCents: number;
  paidAfterCents: number; remainingCents: number;
  breakdown: {
    folios: { folio: number; issuedOn: string; customer: string; totalCents: number; parentCents: number; packages: number }[];
    adjustments: { folio: number; issuedOn: string; customer: string; before: number; after: number; reason: string }[];
    payments: { date: string; cents: number; method: string; reference: string | null }[];
    voidedPayments: { date: string; cents: number; method: string; reason: string | null }[];
    services: { description: string; unit: string; unitCents: number | null; units: number; cents: number }[];
    modes: { mode: string; packages: number; weightLb: number; folios: number }[];
    packages: number;
  };
};

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((Number(cents) || 0) / 100);
const num = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(Number(value) || 0);
const date = (value: string | null | undefined) => {
  if (!value) return "-";
  const [y, m, d] = value.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};
const folioNumber = (value: number) => "#" + String(value).padStart(6, "0");
const MODE: Record<string, string> = { sea: "Marítimo", air: "Aéreo", other: "Otros envíos" };
const UNIT: Record<string, string> = { lb: "lb", unidad: "ud.", unit: "ud.", destinatario: "dest.", recipient: "dest." };

export function settlementFileName(data: Pick<SettlementPdfData, "childName" | "periodUntil">) {
  const slug = data.childName.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `Liquidacion-${slug}-${data.periodUntil}.pdf`;
}

export function settlementPdf(data: SettlementPdfData) {
  const pdf = new jsPDF({ unit: "pt", format: "letter" });
  const navy = "#0B1F4D";
  const muted = "#526078";
  const border = "#DFE5EF";
  const surface = "#F1F5FB";
  const left = 40;
  const right = 572;
  const bottom = 750;
  let y = 48;

  const font = (size: number, color = navy, bold = false) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    pdf.setTextColor(color);
  };
  const ensure = (space: number) => {
    if (y + space > bottom) {
      pdf.addPage();
      y = 48;
    }
  };

  // Encabezado
  pdf.setFillColor(navy);
  pdf.rect(0, 0, 612, 6, "F");
  font(10, muted, true);
  pdf.text(`LIQUIDACIÓN · ${data.parentName.toUpperCase()}`, left, y);
  font(22, navy, true);
  pdf.text(data.childName, left, y + 24);
  font(10, muted);
  pdf.text(`Período: ${data.periodFrom ? `${date(data.periodFrom)} al ` : "hasta el "}${date(data.periodUntil)}`, left, y + 40);
  font(10, navy, true);
  pdf.text(data.statusLabel, right, y, { align: "right" });
  font(9, muted);
  pdf.text(`Cerrada el ${date(data.closedAt)}${data.closedBy ? ` por ${data.closedBy}` : ""}`, right, y + 14, { align: "right" });
  if (data.dueOn) {
    font(10, navy, true);
    pdf.text(`Pagar antes del ${date(data.dueOn)}`, right, y + 28, { align: "right" });
  }
  y += 58;
  if (data.notes) {
    font(9, muted);
    const lines = pdf.splitTextToSize(`Nota: ${data.notes}`, right - left);
    pdf.text(lines, left, y);
    y += lines.length * 12 + 4;
  }

  // Resumen
  const summary: [string, string, boolean?][] = [
    ["Saldo anterior", money(data.openingCents)],
    ["+ Facturas del período", money(data.chargesCents)],
    ...(data.adjustmentsCents ? [[`${data.adjustmentsCents > 0 ? "+" : "-"} Ajustes de períodos anteriores`, money(Math.abs(data.adjustmentsCents))] as [string, string]] : []),
    ["- Pagos del período", money(data.paymentsCents)],
    ["A pagar en este cierre", money(data.closingCents), true],
    ["Pagado después del cierre", money(data.paidAfterCents)],
    ["Queda por pagar", money(data.remainingCents), true],
  ];
  const boxHeight = summary.length * 16 + 16;
  pdf.setFillColor(surface);
  pdf.roundedRect(left, y, 260, boxHeight, 6, 6, "F");
  summary.forEach(([label, value, strong], index) => {
    font(strong ? 10 : 9, navy, Boolean(strong));
    pdf.text(label, left + 12, y + 20 + index * 16);
    pdf.text(value, left + 248, y + 20 + index * 16, { align: "right" });
  });

  // Bultos por vía
  const bx = left + 276;
  font(10, navy, true);
  pdf.text(`Bultos del período: ${data.breakdown.packages}`, bx, y + 16);
  font(8, muted, true);
  pdf.text("VÍA", bx, y + 34);
  pdf.text("FACT.", bx + 120, y + 34, { align: "right" });
  pdf.text("BULTOS", bx + 175, y + 34, { align: "right" });
  pdf.text("LIBRAS", right, y + 34, { align: "right" });
  data.breakdown.modes.forEach((mode, index) => {
    font(9, navy);
    const row = y + 50 + index * 15;
    pdf.text(MODE[mode.mode] ?? mode.mode, bx, row);
    pdf.text(String(mode.folios), bx + 120, row, { align: "right" });
    pdf.text(String(mode.packages), bx + 175, row, { align: "right" });
    pdf.text(`${num(mode.weightLb)} lb`, right, row, { align: "right" });
  });
  if (!data.breakdown.modes.length) {
    font(9, muted);
    pdf.text("Sin envíos en este período.", bx, y + 50);
  }
  y += Math.max(boxHeight, 50 + data.breakdown.modes.length * 15) + 20;

  // Tablas
  const table = (title: string, head: string[], widths: number[], align: ("l" | "r")[], rows: string[][], foot?: string[]) => {
    if (!rows.length) return;
    ensure(60);
    font(11, navy, true);
    pdf.text(title, left, y);
    y += 14;
    const drawHead = () => {
      pdf.setFillColor(surface);
      pdf.rect(left, y - 10, right - left, 16, "F");
      font(8, muted, true);
      let x = left + 6;
      head.forEach((label, i) => {
        pdf.text(label.toUpperCase(), align[i] === "r" ? x + widths[i] - 12 : x, y + 1, { align: align[i] === "r" ? "right" : "left" });
        x += widths[i];
      });
      y += 18;
    };
    drawHead();
    const drawRow = (cells: string[], bold = false) => {
      if (y + 14 > bottom) {
        pdf.addPage();
        y = 48;
        drawHead();
      }
      font(9, navy, bold);
      let x = left + 6;
      cells.forEach((cell, i) => {
        const text = pdf.splitTextToSize(cell, widths[i] - 10)[0] ?? "";
        pdf.text(text, align[i] === "r" ? x + widths[i] - 12 : x, y, { align: align[i] === "r" ? "right" : "left" });
        x += widths[i];
      });
      pdf.setDrawColor(border);
      pdf.line(left, y + 5, right, y + 5);
      y += 15;
    };
    rows.forEach(row => drawRow(row));
    if (foot) drawRow(foot, true);
    y += 14;
  };

  const b = data.breakdown;
  table(`Desglose de lo que cobra ${data.parentName}`, ["Concepto", "Cantidad", "Precio", "Importe"], [242, 110, 90, 90], ["l", "r", "r", "r"],
    b.services.map(s => [s.description, `${num(s.units)} ${UNIT[s.unit] ?? s.unit}`, s.unitCents != null ? money(s.unitCents) : "-", money(s.cents)]),
    ["Total facturas del período", "", "", money(data.chargesCents)]);
  table("Facturas del período", ["Folio", "Fecha", "Cliente", "Bultos", "Total", `Parte ${data.parentName}`], [62, 62, 188, 50, 80, 90],
    ["l", "l", "l", "r", "r", "r"],
    b.folios.map(f => [folioNumber(f.folio), date(f.issuedOn), f.customer, String(f.packages), money(f.totalCents), money(f.parentCents)]));
  table("Ajustes de períodos anteriores", ["Folio", "Fecha", "Cliente", "Motivo", "Antes", "Ahora", "Dif."], [54, 58, 150, 60, 70, 70, 70],
    ["l", "l", "l", "l", "r", "r", "r"],
    b.adjustments.map(a => [folioNumber(a.folio), date(a.issuedOn), a.customer, a.reason, money(a.before), money(a.after), money(a.after - a.before)]));
  table("Pagos anulados de cierres anteriores", ["Fecha", "Forma", "Motivo", "Importe"], [80, 120, 242, 90], ["l", "l", "l", "r"],
    b.voidedPayments.map(p => [date(p.date), p.method, p.reason ?? "", money(p.cents)]));
  table("Pagos del período", ["Fecha", "Forma", "Referencia", "Importe"], [80, 140, 222, 90], ["l", "l", "l", "r"],
    b.payments.map(p => [date(p.date), p.method, p.reference ?? "", money(p.cents)]));

  // Pie
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page);
    font(8, muted);
    pdf.text(`${data.parentName} · ${data.childName} · Liquidación al ${date(data.periodUntil)}`, left, 772);
    pdf.text(`Página ${page} de ${pages}`, right, 772, { align: "right" });
  }
  return pdf;
}
