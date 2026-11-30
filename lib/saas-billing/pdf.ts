import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { jsPDF } from "jspdf";
import {
  balance,
  dateText,
  invoiceChargeRows,
  invoiceLineItems,
  invoicePeriodLabel,
  invoiceState,
  money,
  statusText,
  type Invoice,
} from "./model";

export async function invoicePdf(i: Invoice) {
  const pdf = new jsPDF({ unit: "pt", format: "letter" });
  const navy = "#0B1F4D";
  const muted = "#526078";
  const blue = "#2356A8";
  const surface = "#F1F5FB";
  const border = "#DFE5EF";
  const left = 42;
  const right = 570;
  const width = right - left;
  const reference = i.number || "Borrador sin emitir";
  const formatCount = new Intl.NumberFormat("en-US");

  function font(size: number, color = navy, bold = false) {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    pdf.setTextColor(color);
  }

  function panel(x: number, top: number, w: number, h: number, color = surface) {
    pdf.setFillColor(color);
    pdf.roundedRect(x, top, w, h, 8, 8, "F");
  }

  function rule(y: number) {
    pdf.setDrawColor(border);
    pdf.line(left, y, right, y);
  }

  pdf.setFillColor(blue);
  pdf.rect(0, 0, 612, 6, "F");
  let brandX = left;
  try {
    const logo = await readFile(path.join(process.cwd(), "public/perla/perla-shell.png"));
    pdf.addImage(logo.toString("base64"), "PNG", left, 37, 36, 36);
    brandX += 45;
  } catch {
    // The wordmark also serves as the fallback.
  }
  font(14, navy, true);
  pdf.text("PERLA MARKETPLACE", brandX, 60);
  font(28, navy, true);
  pdf.text("Factura", right, 58, { align: "right" });
  font(11, blue, true);
  pdf.text(reference, right, 77, { align: "right" });

  const metadata = [
    ["PERÍODO", invoicePeriodLabel(i)],
    ["EMISIÓN", dateText(i.issued_on)],
    ["VENCIMIENTO", dateText(i.due_on)],
    ["ESTADO", statusText[invoiceState(i)]],
  ];
  panel(left, 103, width, 56);
  metadata.forEach(([label, value], index) => {
    const x = left + 14 + index * 133;
    font(8, muted, true);
    pdf.text(label, x, 122);
    font(10, navy, true);
    pdf.text(pdf.splitTextToSize(value, 122), x, 140);
  });

  function party(x: number, title: string, name: string, details: (string | undefined)[]) {
    font(8, muted, true);
    pdf.text(title, x, 185);
    font(13, navy, true);
    const nameLines = pdf.splitTextToSize(name, 244);
    pdf.text(nameLines, x, 205);
    let nextY = 205 + nameLines.length * 15;
    font(9, muted);
    for (const detail of details) {
      if (!detail) continue;
      const lines = pdf.splitTextToSize(detail, 244);
      pdf.text(lines, x, nextY);
      nextY += lines.length * 12;
    }
    return nextY;
  }

  const issuerEnd = party(left, "EMISOR", i.issuer.name, [
    i.issuer.address,
    i.issuer.tax_id && `ID fiscal ${i.issuer.tax_id}`,
    i.issuer.email,
    i.issuer.phone,
  ]);
  const clientEnd = party(318, "FACTURADO A", i.client_name, [
    i.store_name !== i.client_name ? i.store_name : undefined,
    i.email,
    i.phone && `WhatsApp ${i.phone}`,
  ]);

  let y = Math.max(issuerEnd, clientEnd) + 12;
  function space(height: number) {
    if (y + height <= 726) return false;
    pdf.addPage();
    font(10, navy, true);
    pdf.text("PERLA MARKETPLACE", left, 41);
    pdf.text(reference, right, 41, { align: "right" });
    rule(52);
    y = 68;
    return true;
  }

  if (i.description && invoiceLineItems(i).length) {
    font(9, muted);
    const description = pdf.splitTextToSize(i.description, width);
    space(description.length * 12 + 22);
    font(9, muted);
    pdf.text(description, left, y);
    y += description.length * 12 + 12;
  }

  function tableHeading() {
    panel(left, y, width, 28, navy);
    font(8, "#FFFFFF", true);
    pdf.text("CONCEPTO", left + 12, y + 17);
    pdf.text("CANTIDAD", 380, y + 17, { align: "right" });
    pdf.text("TARIFA", 466, y + 17, { align: "right" });
    pdf.text("IMPORTE USD", right - 12, y + 17, { align: "right" });
    y += 28;
  }

  space(60);
  tableHeading();
  for (const row of invoiceChargeRows(i)) {
    font(10, navy, true);
    const label =
      row.label === "Comisión de envíos" && row.quantity != null
        ? `${row.label}\nFacturas emitidas en el módulo de envíos`
        : row.label;
    const lines = pdf.splitTextToSize(label, 258);
    const height = Math.max(30, 15 + lines.length * 12);
    if (space(height)) tableHeading();
    font(10, navy, true);
    pdf.text(lines, left + 12, y + 19);
    font(10, muted);
    pdf.text(row.quantity == null ? "—" : formatCount.format(row.quantity), 380, y + 19, { align: "right" });
    pdf.text(row.rate == null ? "—" : money(row.rate), 466, y + 19, { align: "right" });
    font(10, navy, true);
    pdf.text(money(row.amount), right - 12, y + 19, { align: "right" });
    y += height;
    rule(y);
  }
  y += 23;

  const totals: [string, number][] = [["Subtotal", i.subtotal]];
  if (Number(i.discount)) totals.push(["Descuento", -Number(i.discount)]);
  if (Number(i.adjustment)) totals.push(["Ajuste", i.adjustment]);
  if (Number(i.tax)) totals.push(["Impuestos", i.tax]);
  totals.push(["Total USD", i.total], ["Pagado", i.paid]);
  space(52 + totals.length * 19);
  const totalX = 330;
  for (const [label, value] of totals) {
    font(10, navy, label === "Total USD");
    pdf.text(label, totalX + 12, y + 12);
    pdf.text(money(value), right - 12, y + 12, { align: "right" });
    y += 19;
  }
  panel(totalX, y + 3, right - totalX, 37);
  font(11, blue, true);
  pdf.text("Saldo pendiente", totalX + 12, y + 26);
  font(15, navy, true);
  pdf.text(money(balance(i)), right - 12, y + 27, { align: "right" });

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    rule(749);
    font(8, muted);
    pdf.text("Perla Marketplace  /  Facturación en USD", left, 765);
    pdf.text(`${page} / ${pages}`, right, 765, { align: "right" });
  }
  return Buffer.from(pdf.output("arraybuffer"));
}
