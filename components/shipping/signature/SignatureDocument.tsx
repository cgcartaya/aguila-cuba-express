import { signatureCents, type SignatureSnapshot, type SignatureStrokes } from "@/lib/shipping/sender-signature";

export function SignatureInk({ strokes }: { strokes: SignatureStrokes }) {
  return strokes.map((line, index) => <polyline key={index} fill="none" stroke="currentColor"
    strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round"
    points={line.map(([x, y]) => `${x},${y}`).join(" ")} />);
}

export default function SignatureDocument({ snapshot }: { snapshot: SignatureSnapshot }) {
  const rows = [
    ["Remitente", snapshot.sender], ["Destinatario", snapshot.recipient],
    ["Destino", [snapshot.address, snapshot.destination].filter(Boolean).join(" · ")],
    ["Servicio", snapshot.service], ["Peso", snapshot.weight ? `${snapshot.weight} lb` : null],
    ["Cantidad de paquetes", snapshot.package_count],
  ];
  return <article className="space-y-4 break-words text-slate-900">
    <header>
      <p className="text-sm font-semibold text-slate-600">{snapshot.agency}</p>
      <h2 className="text-lg font-bold">Factura de envío {snapshot.number ? `#${snapshot.number}` : ""}</h2>
      {snapshot.tracking && <p className="text-sm">Rastreo {snapshot.tracking}</p>}
    </header>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <div key={label}><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
    {!!(snapshot.lines.length || snapshot.products.length) && <table className="w-full table-fixed text-left text-sm">
      <thead><tr className="border-b"><th scope="col" className="py-2">Concepto</th><th scope="col" className="w-24 text-right">Importe</th></tr></thead>
      <tbody>
        {snapshot.lines.map((line, index) => <tr key={`line-${index}`} className="border-b">
          <td className="py-2 pr-2">{line.description}<span className="block text-xs text-slate-600">{line.quantity} {line.unit}</span></td>
          <td className="text-right">{signatureCents.format(line.total)}</td>
        </tr>)}
        {snapshot.products.map((item, index) => <tr key={`product-${index}`} className="border-b">
          <td className="py-2 pr-2">{item.quantity} × {item.name}</td>
          <td className="text-right">{signatureCents.format(item.quantity * item.unit_price)}</td>
        </tr>)}
      </tbody>
    </table>}
    {!!(snapshot.package_contents?.length || snapshot.pieces?.length) && <div>
      <h3 className="text-sm font-semibold">Contenido declarado</h3>
      <ul className="ml-5 list-disc text-sm">
        {snapshot.package_contents?.map((item, index) => <li key={index}>{item.quantity} × {item.description}</li>)}
        {snapshot.pieces?.map(piece => <li key={piece.id}>{piece.description} · {piece.weight_lb} lb{piece.hbl && ` · HBL ${piece.hbl}`}</li>)}
      </ul>
    </div>}
    {snapshot.notes && <p className="whitespace-pre-line text-sm"><strong>Observaciones</strong> {snapshot.notes}</p>}
    <p className="flex flex-wrap justify-between gap-2 border-t pt-3 font-bold"><span>Total de la factura</span><span>{signatureCents.format(snapshot.total)}</span></p>
  </article>;
}
