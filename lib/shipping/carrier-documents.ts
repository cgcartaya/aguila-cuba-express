export type CarrierProfile = {
  bill_title: string;
  label_title: string;
  origin: string;
  destination: string;
  label_code: "reference" | "hbl" | "postal";
};

export type CarrierPiece = {
  reference: string;
  weight_lb: number | null;
  description: string;
  hbl: string;
  postal_code?: string;
};

export type CarrierDetails = Record<"origin" | "destination" | "mode" | "mbl" | "carrier_reference" | "vehicle" | "notes", string>;

export type CarrierDocumentRecord = {
  id: string;
  created_at: string;
  snapshot: {
    version: number;
    carrier: string;
    carrier_legal_name: string | null;
    profile: CarrierProfile;
    details: CarrierDetails;
    pieces: CarrierPiece[];
    agency: string;
    order_number: number | null;
    tracking: string | null;
    public_tracking: boolean;
    sender: string | null;
    recipient: string | null;
    address: string | null;
    phone: string | null;
    service: string | null;
  };
};

export type CarrierWorkspace = {
  tracking: string | null;
  can_issue: boolean;
  pieces: CarrierPiece[];
  trip: { origin: string | null; destination: string | null; mode: string } | null;
  carriers: { id: string; name: string; profile: CarrierProfile }[];
  history: CarrierDocumentRecord[];
};

export const carrierModes: Record<string, string> = {
  air: "Aéreo", sea: "Marítimo", ground: "Terrestre", mixed: "Mixto", other: "Otro",
};

export function carrierLabelCode(profile: CarrierProfile, piece: CarrierPiece) {
  return profile.label_code === "hbl" ? piece.hbl : profile.label_code === "postal" ? piece.postal_code : piece.reference;
}
