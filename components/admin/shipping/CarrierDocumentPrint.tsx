/* eslint-disable @next/next/no-img-element -- Print the QR data URL at its native resolution. */
import { carrierLabelCode, carrierModes, type CarrierDocumentRecord, type CarrierPiece } from "@/lib/shipping/carrier-documents";

function weight(value: number | null) {
  return value && value > 0 ? `${Number(value).toFixed(2)} lb` : "Sin registrar";
}

export default function CarrierDocumentPrint({ record, piece, qr }: {
  record: CarrierDocumentRecord;
  piece?: CarrierPiece;
  qr: string;
}) {
  const data = record.snapshot;
  const { details, profile } = data;
  const courier = data.carrier_legal_name || data.carrier;
  const date = new Date(record.created_at).toLocaleDateString("es-US");
  const route = [details.origin, details.destination].filter(Boolean).join(" → ");
  if (piece) return <article className="carrier-label carrier-paper">
    <header>
      <p className="font-bold">{courier}</p>
      <p>{profile.label_title || "Etiqueta de transporte"}</p>
      <p className="mt-2 text-xs">{profile.label_code === "hbl" ? "HBL" : profile.label_code === "postal" ? "Código de envío postal" : "Referencia de Perla"}</p>
      <h2 className="text-xl font-bold">{carrierLabelCode(profile, piece)}</h2>
      <p className="text-xs">{piece.reference}</p>
    </header>
    <section className="border-t py-2">
      <p><strong>Para</strong> {data.recipient}</p>
      <p className="whitespace-pre-line">{data.address}</p>
      {data.phone && <p>Tel. {data.phone}</p>}
      {route && <p>{route}</p>}
      {details.mode && <p>{carrierModes[details.mode] ?? details.mode}</p>}
    </section>
    <section className="border-t py-2">
      <p><strong>De</strong> {data.sender}</p>
      <p><strong>Peso</strong> {weight(piece.weight_lb)}</p>
      {piece.hbl && profile.label_code !== "hbl" && <p><strong>HBL</strong> {piece.hbl}</p>}
      {piece.postal_code && profile.label_code !== "postal" && <p><strong>Código del operador</strong> {piece.postal_code}</p>}
      <p>{piece.description}</p>
    </section>
    <footer className="flex items-end justify-between gap-2 border-t pt-2">
      <div><p>{data.agency}</p><p>{date}</p><p>{data.tracking}</p></div>
      {qr && <img src={qr} alt="QR de rastreo de Perla" width={80} height={80} />}
    </footer>
  </article>;

  const totalWeight = data.pieces.reduce((sum, item) => sum + (Number(item.weight_lb) || 0), 0);
  return <article className="carrier-bill carrier-paper">
    <header className="mb-4 border-b border-slate-950 pb-3">
      <p className="text-xs font-semibold uppercase tracking-wide">Formato operativo de Perla</p>
      <h2 className="my-1 text-xl font-bold">{profile.bill_title || "Conocimiento de embarque (BL)"}</h2>
      <p>{courier} · {data.agency}</p>
      <p className="mt-1">Orden {data.order_number ?? "—"} · {date}{data.tracking && ` · Rastreo ${data.tracking}`}</p>
    </header>
    <dl className="mb-4 grid grid-cols-2 gap-2">
      <div><dt className="font-bold">Remitente</dt><dd>{data.sender || "—"}</dd></div>
      <div><dt className="font-bold">Destinatario</dt><dd>{data.recipient || "—"}<br />{data.address}<br />{data.phone}</dd></div>
      <div><dt className="font-bold">Origen</dt><dd>{details.origin || "—"}</dd></div>
      <div><dt className="font-bold">Destino</dt><dd>{details.destination || "—"}</dd></div>
      <div><dt className="font-bold">Modalidad</dt><dd>{carrierModes[details.mode] || data.service || "—"}</dd></div>
      {details.vehicle && <div><dt className="font-bold">Buque, vuelo o vehículo</dt><dd>{details.vehicle}</dd></div>}
      {details.mbl && <div><dt className="font-bold">MBL</dt><dd>{details.mbl}</dd></div>}
      {details.carrier_reference && <div><dt className="font-bold">Referencia del transportista</dt><dd>{details.carrier_reference}</dd></div>}
    </dl>
    <table className="carrier-bill-table w-full table-fixed text-left">
      <thead><tr><th className="w-[27%]">Referencia de Perla</th><th>Contenido</th><th className="w-[25%]">HBL / código del operador</th><th className="w-[16%]">Peso</th></tr></thead>
      <tbody>{data.pieces.map(item => <tr key={item.reference}>
        <td>{item.reference}</td><td>{item.description}</td><td>{[item.hbl, item.postal_code].filter(Boolean).join(" / ") || "—"}</td><td>{weight(item.weight_lb)}</td>
      </tr>)}</tbody>
    </table>
    <p className="mt-3 font-bold">{data.pieces.length} bulto(s) · Peso registrado {weight(totalWeight)}</p>
    {details.notes && <p className="mt-3 whitespace-pre-line">{details.notes}</p>}
    <footer className="mt-6 flex justify-between gap-3 border-t pt-3">
      <p>Datos de transporte preparados por {data.agency}</p>
      {qr && <img src={qr} alt="QR de rastreo de Perla" width={75} height={75} />}
    </footer>
  </article>;
}
