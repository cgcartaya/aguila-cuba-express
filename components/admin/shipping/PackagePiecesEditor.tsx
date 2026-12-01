import { MAX_PACKAGE_PIECES, packagePieceReference, type PackagePiece } from "@/lib/shipping/package-pieces";

export default function PackagePiecesEditor({ pieces, packageNumber, onChange }: {
  pieces: PackagePiece[];
  packageNumber?: number | string | null;
  onChange: (pieces: PackagePiece[]) => void;
}) {
  const input = "mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2";
  function update(index: number, patch: Partial<PackagePiece>) {
    onChange(pieces.map((piece, position) => position === index ? { ...piece, ...patch } : piece));
  }
  return <div className="space-y-3">
    <p className="text-sm text-slate-600">Cada bulto tendrá su propia etiqueta. La tarifa se calcula con el peso total del envío.</p>
    {pieces.map((piece, index) => (
      <fieldset key={piece.id} className="min-w-0 rounded-xl border border-slate-200 p-3">
        <legend className="px-1 text-sm font-bold">
          Bulto {index + 1}{packageNumber ? ` · ${packagePieceReference(packageNumber, piece)}` : ""}
        </legend>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <label className="font-semibold sm:col-span-2">Descripción
            <input value={piece.description} required maxLength={160} className={input}
              onChange={event => update(index, { description: event.target.value })} />
          </label>
          <label className="font-semibold">Peso (lb)
            <input type="number" min="0.01" step="0.01" required value={piece.weight_lb || ""} className={input}
              onChange={event => update(index, { weight_lb: Number(event.target.value) })} />
          </label>
          <label className="font-semibold">HBL del proveedor (opcional)
            <input value={piece.hbl} maxLength={80} className={input}
              onChange={event => update(index, { hbl: event.target.value })} />
          </label>
        </div>
        <button type="button" className="mt-3 text-sm font-semibold text-rose-700"
          onClick={() => onChange(pieces.filter(item => item.id !== piece.id))}>
          Quitar bulto {index + 1}
        </button>
      </fieldset>
    ))}
    <button type="button" disabled={pieces.length >= MAX_PACKAGE_PIECES}
      className="rounded-xl border border-blue-200 px-4 py-2 text-sm font-bold text-blue-800 disabled:opacity-50"
      onClick={() => onChange([...pieces, { id: crypto.randomUUID().slice(0, 8), weight_lb: 0, description: "", hbl: "" }])}>
      Añadir bulto
    </button>
  </div>;
}
