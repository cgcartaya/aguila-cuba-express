export type SignaturePoint = [number, number];
export type SignatureStrokes = SignaturePoint[][];

export type SignatureSnapshot = {
  version: number;
  statement: string;
  agency: string;
  number: number | null;
  tracking: string | null;
  sender: string | null;
  recipient: string | null;
  address: string | null;
  destination: string | null;
  service: string | null;
  weight: number | null;
  package_count?: number | null;
  total: number;
  notes: string | null;
  package_contents: { description: string; quantity: number }[];
  pieces: { id: string; description: string; weight_lb: number; hbl: string }[];
  products: { name: string; quantity: number; unit_price: number }[];
  lines: { description: string; quantity: number; unit: string; unit_price: number; total: number }[];
};

export type SenderSignature = {
  id: string;
  channel: "counter" | "link";
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  signed_at: string | null;
  signer_name: string | null;
  strokes: SignatureStrokes | null;
  snapshot: SignatureSnapshot;
};

export const signatureCents = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });
