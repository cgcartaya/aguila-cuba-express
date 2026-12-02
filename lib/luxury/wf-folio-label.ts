import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import { wfCargoOrigin } from "../saas/wfcargo-hosts";
import { folioRecipientContact, folioRecipientGeography, type FolioDocument } from "./folio-document";

export type WfPackageLabel = { token: string; code: string; contents: string };

export async function createWfFolioLabels(invoice: FolioDocument, labels: WfPackageLabel[]) {
  const shipments = invoice.lines.filter(line => line.kind === "shipment" && (line.recipientId || line.destination));
  if (!shipments.length || shipments.length !== labels.length) throw new Error("Vuelve a abrir el folio para imprimir sus etiquetas.");

  const size: [number, number] = [288, 432];
  const pdf = new jsPDF({ unit: "pt", format: size });
  function block(text: string, y: number, fontSize: number, width = 256, maxLines = 1, bold = false) {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(fontSize);
    const lines: string[] = pdf.splitTextToSize(text, width);
    if (lines.length > maxLines) {
      let last = lines[maxLines - 1];
      while (last.length && pdf.getTextWidth(last + "...") > width) last = last.slice(0, -1);
      lines[maxLines - 1] = last + "...";
    }
    lines.slice(0, maxLines).forEach((line, index) => pdf.text(line, 16, y + index * (fontSize + 2)));
  }
  function divider(y: number) {
    pdf.setLineWidth(0.7).line(16, y, 272, y);
  }

  for (const [index, shipment] of shipments.entries()) {
    if (index > 0) pdf.addPage(size);
    const label = labels[index];
    const contact = folioRecipientContact(invoice, shipment);
    block("WF CARGO", 36, 24, 256, 1, true);
    block(invoice.is_test ? "ETIQUETA DE PRUEBA" : `PAQUETE ${index + 1} DE ${shipments.length}`, 55, 10, 256, 1, true);
    block(`De: ${invoice.customer_name}`, 71, 10);
    divider(80);
    block("CÓDIGO DE ENVÍO", 95, 9, 256, 1, true);
    block(label.code, 120, label.code.length > 20 ? 14 : 22, 256, 2, true);
    block(shipment.description, 157, 12, 256, 1, true);
    divider(168);
    block("PARA", 184, 9, 256, 1, true);
    block(contact.name ?? "", 202, 15, 256, 2, true);
    block(contact.address ?? "", 238, 10, 256, 2);
    block(folioRecipientGeography(contact), 265, 10, 256, 2);
    if (contact.phone) block(`Tel. ${contact.phone}`, 292, 10);
    divider(303);
    block("CONTENIDO DEL PAQUETE", 319, 9, 152, 1, true);
    block(label.contents.replace(/\s+/g, " "), 336, 10, 152, 5);
    block("Escanea para ver el contenido", 410, 9, 256, 1, true);
    const qr = await QRCode.toDataURL(`${wfCargoOrigin}/api/wf-cargo/paquetes/${label.token}`, { margin: 4, width: 360 });
    pdf.addImage(qr, "PNG", 180, 310, 92, 92);
  }
  return pdf.output("blob");
}
