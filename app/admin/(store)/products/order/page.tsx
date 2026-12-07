import ProductCategoryOrderManager from "@/components/admin/products/ProductCategoryOrderManager";
import ProductSectionTabs from "@/components/admin/products/ProductSectionTabs";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

export default function ProductOrderPage() {
  return (
    <main className="min-h-screen bg-slate-50 pb-[calc(7rem+env(safe-area-inset-bottom))]">
      <section className="mx-auto max-w-5xl px-4 py-5">
        <AdminPageHeader eyebrow="Productos" title="Orden por categoría"
          description="Selecciona una categoría y arrastra sus productos para decidir el orden en que aparecen en la tienda." />

        <ProductSectionTabs />
        <ProductCategoryOrderManager />
      </section>
    </main>
  );
}
