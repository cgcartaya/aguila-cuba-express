import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import { customsDisplay } from "../billing/packaging";
import { getContrastTextColor, getSafeAccentOnWhite } from "../admin/theme";
import { contact } from "../../components/landing/luxury/content";
import {
  folioDocumentInfo, folioDocumentNumber, folioIssueDate, folioIssuerContact, folioLineDetails, folioMoney,
  folioPaymentDate, folioRecipientContact, folioRecipientGeography, folioShippingBlocks, folioTotals, type FolioDocument,
} from "./folio-document";

const slate = "#42536A";
const light = "#EDF1F5";
const left = 36;
const right = 576;
const bottom = 744;
const bodyWidth = right - left;
// Helvetica del PDF no tiene emojis: se quitan (y los espacios invisibles) para no imprimir símbolos rotos.
const documentText = (value: string) => value.normalize("NFC").replaceAll("→", "›")
  .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200B}-\u{200F}\u{2060}]/gu, "")
  .replace(/[ \t]{2,}/g, " ").trim();

export async function createLuxuryFolioPdf(invoice: FolioDocument, logoPng: Uint8Array | null, shareUrl?: string) {
  const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
  const number = folioDocumentNumber(invoice.folio);
  const info = folioDocumentInfo(invoice);
  const { issuer } = invoice;
  const wf = invoice.agency === "wf-cago";
  const standard = wf || Boolean(issuer);
  const company = issuer?.name || (wf ? "WF Cargo" : "Luxury Travel Point & Services LLC");
  const primary = issuer?.primary || "#102743";
  const navy = getSafeAccentOnWhite(primary);
  const gold = issuer?.secondary || "#A57318";
  pdf.setProperties({ title: `Factura ${company} · Folio ${number}` });
  let y = 0;

  function font(size: number, bold = false, color = navy) {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    pdf.setTextColor(color);
  }

  function wrap(value: string, width: number): string[] {
    return pdf.splitTextToSize(documentText(value), width);
  }

  function header(firstPage: boolean) {
    if (logoPng) {
      const logoHeight = firstPage ? 55 : 32;
      const image = pdf.getImageProperties(logoPng);
      const width = Math.min(110, logoHeight * image.width / image.height);
      pdf.addImage(logoPng, "PNG", left, 33, width, width * image.height / image.width, "agency-logo");
    }
    font(firstPage ? 12 : 10, true);
    const companyLines = issuer ? wrap(company, 310) : [company];
    pdf.text(companyLines, 299, 45, { align: "center" });
    const contactTop = 60 + (companyLines.length - 1) * 14;
    let contactRows = 0;
    if (firstPage) {
      font(8.5, false, slate);
      const contactLines = issuer ? folioIssuerContact(issuer).flatMap(line => wrap(line, 310)) : wf ? ["wfcargoenviospsl.com"] : [contact.address, `Tel. y WhatsApp +1 ${contact.phone}`, contact.email, "www.LuxuryTravelPoint.com"];
      contactRows = contactLines.length;
      contactLines.forEach((line, index) => pdf.text(line, 299, contactTop + index * 12, { align: "center" }));
    }
    font(firstPage ? 16 : 12, true);
    pdf.text("FACTURA", right, 46, { align: "right" });
    font(10, true);
    pdf.text(`Folio #${number}`, right, 63, { align: "right" });
    if (firstPage) {
      font(9, false, slate);
      pdf.text((folioPaymentDate(invoice.issued_on) || folioIssueDate(invoice.created_at)), right, 78, { align: "right" });
      if (invoice.is_test) pdf.text("Folio de prueba", right, 92, { align: "right" });
      if (info.travel && !standard) {
        font(8, true);
        pdf.text("Seller of Travel · Registro ST46096", 299, 111, { align: "center" });
      }
    }
    const divider = firstPage ? Math.max(122, contactTop + contactRows * 12) : Math.max(73, contactTop);
    pdf.setDrawColor(gold).setLineWidth(1).line(left, divider, right, divider);
    y = divider + 21;
  }

  function ensure(height: number) {
    if (y + height <= bottom) return false;
    pdf.addPage("letter");
    header(false);
    return true;
  }

  function paragraph(value: string, lineHeight = 12, spacing = 5) {
    font(9, false, slate);
    const lines = wrap(value, bodyWidth);
    for (const line of lines) {
      if (ensure(lineHeight)) font(9, false, slate);
      pdf.text(line, left, y);
      y += lineHeight;
    }
    y += spacing;
  }

  function heading(value: string) {
    ensure(34);
    font(10, true);
    pdf.text(value, left, y);
    y += 16;
  }

  header(true);
  const customer = [
    invoice.customer_name, invoice.sender_contact?.address, invoice.sender_contact?.phone,
    info.details.email, info.details.identification ? `Identificación · ${info.details.identification}` : null,
  ].filter((value): value is string => Boolean(value));
  const summary = [
    info.categories.length ? `Categoría · ${info.categories.join(", ")}` : null,
    info.details.office.trim() ? `Oficina · ${info.details.office}` : null, info.details.attendedBy ? `Atendido por · ${info.details.attendedBy}` : null,
    `Estado · ${info.status}`,
    invoice.customer_due_on && info.saldo > 0 && !invoice.cancelled_at
      ? `Vencimiento · ${folioPaymentDate(invoice.customer_due_on)}` : null,
  ].filter((value): value is string => Boolean(value));
  font(9);
  const columns = [customer, summary].map(values => values.flatMap(value => wrap(value, 240)));
  pdf.setFillColor(light).roundedRect(left, y - 9, bodyWidth, 30 + Math.max(...columns.map(lines => lines.length)) * 12, 5, 5, "F");
  ["DATOS DEL CLIENTE", "DATOS DEL SERVICIO"].forEach((title, index) => {
    const x = left + 12 + index * 270;
    font(9, true);
    pdf.text(title, x, y + 7);
    font(9, false, slate);
    columns[index].forEach((line, row) => pdf.text(line, x, y + 23 + row * 12));
  });
  y += 44 + Math.max(...columns.map(lines => lines.length)) * 12;

  const recipients = new Map<string, ReturnType<typeof folioRecipientContact>>();
  const recipientKeys = invoice.lines.map(line => {
    const contact = folioRecipientContact(invoice, line);
    const key = line.recipientId || line.destination;
    if (key && (contact.name || contact.address || contact.phone)) recipients.set(key, contact);
    return key;
  });
  if (wf && recipients.size) {
    heading(recipients.size === 1 ? "DATOS DEL DESTINATARIO" : "DATOS DE LOS DESTINATARIOS");
    for (const contact of recipients.values()) {
      ensure(54);
      font(10, true);
      for (const name of wrap(contact.name ?? "", bodyWidth)) {
        if (ensure(14)) font(10, true);
        pdf.text(name, left, y);
        y += 14;
      }
      if (contact.address) paragraph(contact.address, 12, 0);
      const locality = [folioRecipientGeography(contact), contact.phone && `Tel. ${contact.phone}`].filter(Boolean).join(" · ");
      if (locality) paragraph(locality);
    }
    y += 8;
  }

  function tableHeader() {
    ensure(42);
    pdf.setFillColor(primary).rect(left, y - 12, bodyWidth, 22, "F");
    font(8, true, getContrastTextColor(primary));
    pdf.text("DESCRIPCIÓN", left + 8, y + 2);
    pdf.text("CANT.", 419, y + 2, { align: "right" });
    pdf.text("PRECIO", 489, y + 2, { align: "right" });
    pdf.text("IMPORTE", right - 8, y + 2, { align: "right" });
    y += 24;
  }

  tableHeader();
  let previousSection = "";
  for (const [index, line] of invoice.lines.entries()) {
    font(9, true);
    const description = wf && line.kind === "shipment"
      ? line.description.replace(/\baereo\b/gi, "Aéreo") : line.description;
    const titles = wrap(line.kind === "customs" && customsDisplay(line.description) ? "Arancel aduanal" : description, 315);
    const recipient = line.recipientId ? invoice.recipient_contacts?.[line.recipientId] : undefined;
    const recipientText = recipient?.name
      ? [recipient.name, recipient.address, recipient.phone].filter(Boolean).join(" · ")
      : line.recipientId ? line.destination : undefined;
    const extra = folioLineDetails(wf ? { ...line, destination: undefined } : line);
    const customs = line.kind === "customs" ? customsDisplay(line.description) : null;
    if (customs) {
      if (customs.quantity != null) extra.unshift(`Cantidad de artículos · ${customs.quantity}`);
      extra.unshift(`Artículo · ${customs.article}`);
    } else if (line.kind === "customs" && (line as { packaging?: boolean }).packaging) {
      extra.unshift("Embalaje del bulto");
    }
    if (line.kind === "shipment") {
      for (const piece of (invoice.packages ?? []).filter(item => item.line === index + 1)) {
        const weight = Number(piece.weightLb);
        extra.push(`Bulto ${piece.pieceNumber} de ${piece.pieceCount} · ${piece.code}${weight > 0 ? ` · ${weight} lb` : ""}`);
        const contents = (piece.contents ?? "").split("\n").map(text => text.trim()).filter(Boolean);
        extra.push(contents.length ? `Contenido · ${contents.join(", ")}` : "Contenido · sin especificar");
      }
    }
    const recipientKey = recipientKeys[index];
    const lineRecipient = wf
      ? recipients.size > 1 && recipientKey ? recipients.get(recipientKey)?.name || recipients.get(recipientKey)?.address : undefined
      : recipientText;
    if (wf && line.kind === "remittance" && line.remittanceFeeCents != null) {
      extra.unshift(`Monto a entregar · ${folioMoney(Math.round(line.unitPrice * 100))}`);
    }
    if (lineRecipient) extra.unshift(`Destinatario · ${lineRecipient}`);
    font(8, false, slate);
    const details = extra.flatMap(value => wrap(value, 315));
    const section = line.kind === "shipment" || line.kind === "customs" ? "ENVÍOS Y ARANCELES"
      : line.kind === "product" ? "PRODUCTOS" : line.kind === "remittance" ? "REMESAS"
      : ["passport", "immigration"].includes(line.kind) ? "TRÁMITES" : "OTROS CONCEPTOS";
    const sectionChanged = wf && section !== previousSection;
    const newPage = ensure((titles.length + details.length) * 11 + 16 + (sectionChanged ? 14 : 0));
    if (newPage) tableHeader();
    if (wf && (sectionChanged || newPage)) {
      font(8, true, slate);
      pdf.text(section, left + 8, y);
      y += 14;
    }
    previousSection = section;
    font(9, true);
    pdf.text(`${line.units} ${line.unit === "unidad" ? "ud." : line.unit}`, 419, y, { align: "right" });
    pdf.text(line.gift ? folioMoney(0) : line.returningOffer ? "—" : folioMoney(Math.round(line.unitPrice * 100)), 489, y, { align: "right" });
    pdf.text(folioMoney(line.cents), right - 8, y, { align: "right" });
    for (const title of titles) {
      pdf.text(title, left + 8, y);
      y += 11;
    }
    font(8, false, slate);
    for (const text of details) {
      if (ensure(12)) {
        tableHeader();
        font(8, false, slate);
      }
      pdf.text(text, left + 8, y);
      y += 11;
    }
    pdf.setDrawColor(light).setLineWidth(0.6).line(left, y - 3, right, y - 3);
    y += 9;
  }

  const totals = folioTotals(invoice);
  if (invoice.payment_control) {
    totals.push(["Total pagado", info.paid]);
    if (!invoice.cancelled_at) totals.push(["Saldo pendiente", info.saldo]);
  }
  const testQr = invoice.is_test ? issuer?.origin || (wf ? `WF Cargo · Factura de prueba · Folio ${number}` : undefined) : undefined;
  const qrValue = shareUrl || testQr;
  ensure(Math.max(qrValue ? 85 : 0, 36 + totals.length * 15));
  const totalsStart = y;
  if (qrValue) {
    const qr = await QRCode.toDataURL(qrValue, { width: 280, margin: 4, errorCorrectionLevel: "M" });
    pdf.addImage(qr, "PNG", left, totalsStart - 11, 72, 72);
    font(8.5, true);
    if (shareUrl) pdf.textWithLink("Consultar factura y saldo", left + 76, totalsStart + 14, { url: shareUrl });
    else pdf.text("QR de prueba · Folio " + number, left + 76, totalsStart + 14);
    font(8, false, slate);
    pdf.text(shareUrl ? "Escanea el QR o abre el enlace." : "Identifica el ejemplo al escanearlo.", left + 76, totalsStart + 29);
  }
  const totalsX = 365;
  pdf.setFillColor(light).roundedRect(totalsX - 10, y - 11, right - totalsX + 10, totals.length * 15 + 10, 4, 4, "F");
  for (const [label, amount] of totals) {
    font(standard && (label === "Total USD" || label === "Saldo pendiente") ? 11 : 9.5,
      label === "Total USD" || label === "Saldo pendiente" || (standard && label === "Total pagado"));
    pdf.text(label, totalsX, y);
    pdf.text(folioMoney(amount), right - 10, y, { align: "right" });
    y += 15;
  }
  y = Math.max(y + 13, qrValue ? totalsStart + 74 : 0);

  if (invoice.payments?.length) {
    heading("PAGOS REGISTRADOS");
    for (const payment of invoice.payments) {
      paragraph([folioPaymentDate(payment.receivedOn), payment.kind === "refund" ? "Reembolso" : "", payment.publicMethod || "Pago registrado",
        folioMoney(payment.cents), payment.reference ? `Ref. ${payment.reference}` : ""].filter(Boolean).join(" · "));
    }
  }

  if (info.details.notes) {
    heading("OBSERVACIONES");
    for (const line of info.details.notes.split("\n")) paragraph(line);
  }
  for (const [title, description] of folioShippingBlocks(invoice)) {
    heading(title.toLocaleUpperCase("es"));
    for (const part of description.split(/\n+/)) if (documentText(part)) paragraph(part);
  }
  if (info.details.terms.trim()) {
    heading("CONDICIONES DEL SERVICIO");
    for (const part of info.details.terms.trim().split(/\n+/)) paragraph(part, 11, 3);
  }

  if (info.details.showSignature) {
    ensure(63);
    font(9, true);
    pdf.text("FIRMA DEL CLIENTE", left, y + 5);
    font(9, false, slate);
    pdf.text(wrap(invoice.customer_name, 340), left, y + 20);
    pdf.text((folioPaymentDate(invoice.issued_on) || folioIssueDate(invoice.created_at)), right, y + 20, { align: "right" });
    pdf.setDrawColor(slate).line(left, y + 48, left + 252, y + 48);
  }

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    pdf.setDrawColor(gold).setLineWidth(0.7).line(left, 759, right, 759);
    font(8, false, slate);
    pdf.text(`${company} · Folio #${number}`, left, 775);
    pdf.text(`Página ${page} de ${pages}`, right, 775, { align: "right" });
  }
  return pdf.output("arraybuffer");
}
