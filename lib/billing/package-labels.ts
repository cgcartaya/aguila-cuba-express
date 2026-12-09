import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import { code128Widths } from "./code128";
import { folioRecipientContact, type FolioDocument, type FolioDocumentLine } from "../luxury/folio-document";

/** Un bulto (caja) de un folio, tal como lo devuelven las RPC de billing_folio_packages. */
export type FolioPackage = {
  id: string;
  lineKey: string;
  shipmentNumber: number;
  pieceNumber: number;
  pieceCount: number;
  code: string;
  token: string;
  shipmentId: string | null;
  trackingCode: string | null;
  status: string | null;
  contents: string | null;
  weightLb: number | null;
  lengthIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  printCount: number;
  lastPrintedAt: string | null;
  /** HAWB que asignó el proveedor (SolvedCargo) a este bulto. */
  providerHawb?: string | null;
  providerSentAt?: string | null;
};

type KeyedLine = FolioDocumentLine & { financeKey?: string };

/** Renglón de envío al que pertenece cada bulto (financeKey o "line-<posición>"). */
export function packageLines(invoice: FolioDocument) {
  const lines = new Map<string, FolioDocumentLine>();
  (invoice.lines as KeyedLine[]).forEach((line, index) => lines.set(line.financeKey ?? `line-${index + 1}`, line));
  return lines;
}

export function cubicFeet(item: Pick<FolioPackage, "lengthIn" | "widthIn" | "heightIn">) {
  if (!item.lengthIn || !item.widthIn || !item.heightIn) return null;
  return Math.round(item.lengthIn * item.widthIn * item.heightIn / 1728 * 100) / 100;
}

export function packageMeasures(item: FolioPackage) {
  const feet = cubicFeet(item);
  return [
    item.weightLb ? `${Number(item.weightLb)} lb` : "",
    item.lengthIn && item.widthIn && item.heightIn ? `${Number(item.lengthIn)}×${Number(item.widthIn)}×${Number(item.heightIn)} in` : "",
    feet ? `${feet} ft3` : "",
  ].filter(Boolean).join(" · ");
}

/** PDF de etiquetas 4 × 6 in (288 × 432 pt), una por bulto. */
export async function createPackageLabelsPdf({ invoice, packages, agencyName, origin }: {
  invoice: FolioDocument; packages: FolioPackage[]; agencyName: string; origin: string;
}) {
  if (!packages.length) throw new Error("Este folio no tiene bultos para imprimir.");
  const lines = packageLines(invoice);
  const size: [number, number] = [288, 432];
  const pdf = new jsPDF({ unit: "pt", format: size });
  const left = 16;
  const width = 256;
  const total = packages.length;

  function text(value: string, y: number, fontSize: number, opts: { width?: number; maxLines?: number; bold?: boolean; x?: number } = {}) {
    const { width: boxWidth = width, maxLines = 1, bold = false, x = left } = opts;
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(fontSize);
    const rows: string[] = pdf.splitTextToSize(value, boxWidth);
    if (rows.length > maxLines) {
      let last = rows[maxLines - 1];
      while (last.length && pdf.getTextWidth(last + "...") > boxWidth) last = last.slice(0, -1);
      rows[maxLines - 1] = last + "...";
    }
    rows.slice(0, maxLines).forEach((row, index) => pdf.text(row, x, y + index * (fontSize + 2)));
    return Math.min(rows.length, maxLines);
  }
  const divider = (y: number) => pdf.setLineWidth(0.7).line(left, y, left + width, y);

  /** Banda negra con la provincia en grande (y el municipio al lado), para clasificar los bultos a simple vista. */
  function provinceBand(contact: { province?: string | null; municipality?: string | null }, y: number) {
    const height = 24;
    const province = contact.province?.trim().toUpperCase();
    if (!province) {
      pdf.setDrawColor(0, 0, 0).setLineWidth(1.2).rect(left, y, width, height, "S");
      text("PROVINCIA NO REGISTRADA", y + 16, 11, { bold: true, x: left + 8, width: width - 16 });
      return;
    }
    pdf.setFillColor(0, 0, 0).rect(left, y, width, height, "F");
    pdf.setTextColor(255, 255, 255);
    const municipality = contact.municipality?.trim();
    const showMunicipality = Boolean(municipality);
    pdf.setFont("helvetica", "bold").setFontSize(16);
    const provinceWidth = Math.min(pdf.getTextWidth(province), width - 16);
    text(province, y + 17, 16, { bold: true, x: left + 8, width: width - 16 });
    if (showMunicipality && provinceWidth < width - 70) {
      text(`· ${municipality}`, y + 16, 10, { x: left + 8 + provinceWidth + 6, width: width - 22 - provinceWidth });
    }
    pdf.setTextColor(0, 0, 0);
  }

  function barcode(value: string, y: number, height: number) {
    const widths = code128Widths(value);
    const modules = widths.reduce((sum, item) => sum + item, 0);
    // Zona silenciosa de ~10 módulos a cada lado.
    const unit = Math.min(1.6, width / (modules + 20));
    let x = left + (width - modules * unit) / 2;
    pdf.setFillColor(0, 0, 0);
    widths.forEach((bars, index) => {
      if (index % 2 === 0) pdf.rect(x, y, bars * unit, height, "F");
      x += bars * unit;
    });
  }

  for (const [index, item] of packages.entries()) {
    if (index > 0) pdf.addPage(size);
    const line = lines.get(item.lineKey);
    const contact = line ? folioRecipientContact(invoice, line) : {};

    // Encabezado
    text(agencyName.toUpperCase() || "ENVÍO", 30, 18, { bold: true, width: 180 });
    text(`BULTO ${index + 1} DE ${total}`, 30, 11, { bold: true, x: 190, width: 82 });
    text(invoice.is_test ? "ETIQUETA DE PRUEBA" : `Folio #${String(invoice.folio).padStart(6, "0")} · Caja ${item.pieceNumber} de ${item.pieceCount}`, 46, 9);
    divider(54);

    // Código de barras + código legible
    barcode(item.code, 62, 58);
    text(item.code, 136, item.code.length > 22 ? 13 : 17, { bold: true });
    text(line?.description ?? "Envío", 152, 10, { maxLines: 1 });
    divider(160);

    // Destinatario
    text("PARA", 174, 8, { bold: true });
    text(contact.name ?? "", 191, 15, { bold: true, maxLines: 2 });
    text(contact.address ?? "", 224, 10, { maxLines: 2 });
    provinceBand(contact, 242);
    if (contact.phone) text(`Tel. ${contact.phone}`, 278, 11, { bold: true });
    text(`De: ${invoice.customer_name}`, 293, 9);
    divider(301);

    // Contenido + QR
    text("CONTENIDO", 315, 8, { bold: true, width: 160 });
    text((item.contents || "Contenido no registrado.").split(/\n+/).map(part => part.trim()).filter(Boolean).join(" · ").replace(/\s+/g, " "), 329, 9, { width: 160, maxLines: 5 });
    const measures = packageMeasures(item);
    if (measures) text(measures, 396, 9, { bold: true, width: 160 });
    if (item.trackingCode && item.trackingCode !== item.code) text(`Rastreo: ${item.trackingCode}`, 410, 8, { width: 160 });
    text("Escanea: contenido", 422, 7, { x: 190, width: 82 });
    const qr = await QRCode.toDataURL(`${origin}/api/paquetes/${item.token}`, { margin: 1, width: 300 });
    pdf.addImage(qr, "PNG", 190, 318, 82, 82);
  }
  return pdf.output("blob");
}
