import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Factura del envío",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function DocumentLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ trackingCode: string }>;
}) {
  const { trackingCode } = await params;
  if (/^ACE-[A-Z0-9]{6,12}$/i.test(trackingCode)) {
    redirect(`/rastrear/${encodeURIComponent(trackingCode)}`);
  }
  return children;
}
