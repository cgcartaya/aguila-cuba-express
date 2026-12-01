import type { Metadata } from "next";
import SenderSigningForm from "@/components/shipping/signature/SenderSigningForm";

export const metadata: Metadata = {
  title: "Firma del remitente",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ShipmentSigningPage() {
  return <SenderSigningForm />;
}
