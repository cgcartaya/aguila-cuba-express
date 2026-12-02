import { redirect } from "next/navigation";
import { folioProvidersHref } from "@/lib/admin/navigation-access";

export default async function FolioCatalogPage({ params }: { params: Promise<{ catalog: string }> }) {
  const { catalog } = await params;
  redirect(catalog === "proveedores" ? folioProvidersHref : "/admin/facturacion/formas-de-pago");
}
