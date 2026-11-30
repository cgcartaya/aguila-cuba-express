import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Recibo de pago",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function DocumentLayout({ children }: { children: ReactNode }) {
  return children;
}
