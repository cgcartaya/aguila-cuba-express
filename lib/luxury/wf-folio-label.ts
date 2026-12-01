import { jsPDF } from "jspdf";
import { folioDocumentNumber, folioRecipientContact, folioRecipientGeography, type FolioDocument } from "./folio-document";

export function createWfFolioLabels(invoice: FolioDocument) {
  const shipments = invoice.lines.filter(line => line.kind === "shipment" && (line.recipientId || line.destination));
  if (!shipments.length) throw new Error("Este folio no tiene envíos con destinatario.");

  const size: [number, number] = [4, 6];
  const pdf = new jsPDF({ unit: "in", format: size });
  const folio = folioDocumentNumber(invoice.folio);
  for (const [index, shipment] of shipments.entries()) {
    if (index > 0) pdf.addPage(size);
    let y = 0.38;
    function write(text: string, fontSize = 12, bold = false) {
      pdf.setFont("helvetica", bold ? "bold" : "normal");
      pdf.setFontSize(fontSize);
      const lines: string[] = pdf.splitTextToSize(text, 3.5);
      for (const line of lines) {
        if (y > 5.65) {
          pdf.addPage(size);
          pdf.text(`WF Cargo · Folio ${folio} · Envío ${index + 1} (continuación)`, 0.25, 0.38);
          y = 0.75;
        }
        pdf.text(line, 0.25, y);
        y += fontSize / 60;
      }
    }
    write("WF Cargo", 19, true);
    write(`Folio ${folio} · Envío ${index + 1} de ${shipments.length}`, 11);
    if (invoice.is_test) write("ETIQUETA DE PRUEBA", 13, true);
    if (invoice.cancelled_at) write("FACTURA CANCELADA", 13, true);
    const contact = folioRecipientContact(invoice, shipment);
    y += 0.18;
    write("DESTINATARIO", 11, true);
    if (contact.name) write(contact.name, 16, true);
    if (contact.address) write(contact.address);
    const geography = folioRecipientGeography(contact);
    if (geography) write(geography);
    if (contact.phone) write(`Tel. ${contact.phone}`);
    y += 0.18;
    write(shipment.description, 12, true);
    if (shipment.guide) write(`Guía: ${shipment.guide}`, 11);
    if (shipment.hbl) write(`HBL: ${shipment.hbl}`, 11);
  }
  return pdf.output("blob");
}
