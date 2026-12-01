import { packageNumber } from "./package-label";

export type PackagePiece = {
  id: string;
  weight_lb: number;
  description: string;
  hbl: string;
};

export const MAX_PACKAGE_PIECES = 20;

export function packagePiecesWeight(pieces: PackagePiece[]) {
  return pieces.reduce((cents, piece) => cents + Math.round(piece.weight_lb * 100), 0) / 100;
}

export function packagePieceReference(number: string | number | null | undefined, piece: PackagePiece) {
  return `${packageNumber(number)}-${piece.id.toUpperCase()}`;
}

export function normalizePackagePieces(pieces: PackagePiece[]) {
  if (!Array.isArray(pieces) || pieces.length > MAX_PACKAGE_PIECES) {
    throw new Error(`Puedes registrar hasta ${MAX_PACKAGE_PIECES} bultos por envío.`);
  }
  const ids = new Set<string>();
  return pieces.map(piece => {
    const { id, weight_lb } = piece;
    const description = piece.description.trim();
    const hbl = piece.hbl.trim();
    const cents = Math.round(weight_lb * 100);
    if (!/^[a-f0-9]{8}$/.test(id) || ids.has(id)) throw new Error("Las referencias de los bultos deben ser únicas.");
    if (!Number.isFinite(weight_lb) || cents <= 0 || Math.abs(cents / 100 - weight_lb) > 1e-8) {
      throw new Error("Indica un peso positivo con hasta dos decimales para cada bulto.");
    }
    if (!description || description.length > 160 || hbl.length > 80) {
      throw new Error("Completa la descripción de cada bulto y revisa la longitud de los HBL.");
    }
    ids.add(id);
    return { id, weight_lb, description, hbl };
  });
}
