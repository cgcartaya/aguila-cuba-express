"use client";

/* =========================================================
   PÁGINA PRINCIPAL - TIENDA POR SLUG

   - Header y categorías sticky viven en layout.
   - La página solo controla el contenido:
     Banner → Categorías/cuadrículas → Combos → Productos.
   - Search V2 con resultados planos.
   - HelpCard usa la Configuración General de la tienda.
========================================================= */

import { useEffect, useMemo, useState } from "react";
import ProvinceCarousel from "@/components/tienda/ProvinceCarousel";
import { useParams } from "next/navigation";
import { catalogWeightLb } from "@/lib/storefront/catalog-filters";
import { searchProducts } from "@/lib/utils/search";
import { getStoreProductsByStoreId } from "@/lib/services/products";
import {
  getPublicActiveCategoriesByStoreId as getActiveCategoriesByStoreId,
  getPublicStoreSettings as getStoreSettings,
} from "@/lib/services/settings";
import { getStoreBySlug } from "@/lib/services/stores";

import RemittanceEntry from "@/components/remittances/RemittanceEntry";
import RestaurantEntry from "@/components/restaurant/RestaurantEntry";
import MainBanner from "@/components/tienda/MainBanner";
import StoreCombosSection from "@/components/tienda/combos/StoreCombosSection";
import CatalogFilters from "@/components/tienda/CatalogFilters";
import CategoryProductsSection from "@/components/tienda/CategoryProductsSection";
import DeliveryBanner from "@/components/tienda/DeliveryBanner";
import HelpCard from "@/components/tienda/HelpCard";
import CategoriesShowcaseCarousel from "@/components/tienda/CategoriesShowcaseCarousel";
import HomeFeaturedProducts from "@/components/tienda/HomeFeaturedProducts";
import SearchResultsSection from "@/components/tienda/search/SearchResultsSection";
import { useCart } from "@/contexts/CartContext";
import { useTiendaSearch } from "@/components/tienda/search/TiendaSearchContext";
import SupermarketHome from "@/components/tienda/supermercado/SupermarketHome";
import { useStorefrontTemplate } from "@/lib/storefront/templates";
import type { Product } from "@/types/cart";
import type {
  Category,
  StoreSettings,
} from "@/components/admin/settings/types";
import type { Store } from "@/lib/saas/store-types";

type ProductImage = {
  image_url: string;
  is_main: boolean;
  position: number | null;
};

type ProductFromSupabase = Product & {
  product_images?: ProductImage[] | null;
};

type StorePageClientProps = {
  /** Slug resuelto fuera de la URL (rutas /tienda sin slug). */
  slug?: string;
};

export default function StoreSlugTiendaPage({ slug: slugProp }: StorePageClientProps = {}) {
  const params = useParams();
  const slug = slugProp ?? (params.slug as string);

  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [productos, setProductos] = useState<Product[]>([]);
  const [categorias, setCategorias] = useState<Category[]>([]);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);
  const [storeLoaded, setStoreLoaded] = useState(false);

  const { search } = useTiendaSearch();
  const { template } = useStorefrontTemplate();
  const { addToCart } = useCart();

  const busqueda = search.trim();
  const hayBusqueda = busqueda.length > 0;

  // Compatibilidad: si el campo aún no existe o viene null, la sección se muestra.
  const sectionEnabled = (value: boolean | null | undefined) => value !== false;

  useEffect(() => {
    let mounted = true;

    async function cargarDatos() {
      if (!slug) return;

      setStoreLoaded(false);

      const currentStore = await getStoreBySlug(slug);

      if (!mounted) return;

      if (!currentStore) {
        setProductos([]);
        setCategorias([]);
        setStoreId(null);
        setStore(null);
        setStoreSettings(null);
        setStoreLoaded(true);
        return;
      }

      setStore(currentStore);
      setStoreId(currentStore.id);

      const [
        { data: productsData, error },
        { data: categoriesData, error: categoriesError },
        { data: settingsData, error: settingsError },
      ] = await Promise.all([
        getStoreProductsByStoreId(currentStore.id),
        getActiveCategoriesByStoreId(currentStore.id),
        getStoreSettings(currentStore.id),
      ]);

      if (!mounted) return;

      if (error || categoriesError || settingsError) {
        console.error("Error cargando catálogo:", error || categoriesError || settingsError);
        setLoadError(true);
        return;
      }
      setLoadError(false);

      const productosConImagenPrincipal =
        ((productsData || []) as ProductFromSupabase[]).map((producto) => {
          const imagenPrincipal =
            producto.product_images?.find((img) => img.is_main) ||
            producto.product_images
              ?.slice()
              .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];

          return {
            ...producto,
            image_url: imagenPrincipal?.image_url || producto.image_url,
          };
        }) || [];

      setProductos(productosConImagenPrincipal);
      setCategorias((categoriesData as Category[]) || []);
      setStoreSettings((settingsData as StoreSettings) || null);
      setStoreLoaded(true);
    }

    cargarDatos();

    return () => {
      mounted = false;
    };
  }, [slug, retry]);

  const combosCategory = store?.storefront_combos_by_province
    ? categorias.find((category) => category.name.trim().toLowerCase() === "combos")
    : undefined;
  const catalogProducts = useMemo(() => productos.filter(
    (product) => !combosCategory || product.category !== combosCategory.name,
  ), [productos, combosCategory]);

  const productosBuscados = useMemo(() => {
    if (!hayBusqueda) return catalogProducts;

    return searchProducts(catalogProducts, busqueda);
  }, [catalogProducts, busqueda, hayBusqueda]);

  const showWeightFilter = useMemo(
    () => productos.some((product) => catalogWeightLb(product) !== null),
    [productos],
  );

  const productosDestacados = useMemo(() => {
    return catalogProducts
      .filter((producto) => producto.is_home_featured)
      .sort((a, b) => {
        const orderA = a.home_featured_order ?? Number.MAX_SAFE_INTEGER;
        const orderB = b.home_featured_order ?? Number.MAX_SAFE_INTEGER;
        return orderA - orderB;
      });
  }, [catalogProducts]);

  const productosPorCategoria = useMemo(() => {
    return categorias
      .map((categoria) => ({
        categoria: categoria.name,
        color: categoria.color,
        productos: catalogProducts.filter(
          (producto) => producto.category === categoria.name
        ),
      }))
      .filter((grupo) => grupo.productos.length > 0);
  }, [categorias, catalogProducts]);

  return (
    <>
     <main className="min-h-[100dvh] pb-[calc(6rem+env(safe-area-inset-bottom))]">
      {loadError && (
        <div role="alert" className="mx-auto my-6 max-w-3xl rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
          <p>No pudimos cargar el catálogo. Comprueba tu conexión e inténtalo de nuevo.</p>
          <button type="button" className="mt-3 rounded-lg border border-red-300 bg-white px-4 py-2 font-semibold" onClick={() => { setLoadError(false); setRetry((value) => value + 1); }}>Reintentar carga</button>
        </div>
      )}
      {hayBusqueda ? (
        <SearchResultsSection
          products={productosBuscados}
          showWeightFilter={showWeightFilter}
          onAddToCart={addToCart}
        />
      ) : template === "supermercado" && storeLoaded && storeId ? (
        <>
          <RestaurantEntry storeSlug={store?.slug} />
          <RemittanceEntry storeSlug={store?.slug} />
          <SupermarketHome
            store={store}
            storeId={storeId}
            slug={slug}
            products={catalogProducts}
            featuredProducts={productosDestacados}
            categories={categorias}
            settings={storeSettings}
            onAddToCart={addToCart}
          />
        </>
      ) : (
        <>
          <RestaurantEntry storeSlug={store?.slug} />
          <RemittanceEntry storeSlug={store?.slug} />
          {sectionEnabled(storeSettings?.show_hero) && (
            <div className="mt-4 md:mt-5">
              {storeLoaded && storeId && (
                <MainBanner storeId={storeId} storeSlug={slug} />
              )}
            </div>
          )}

          {sectionEnabled(storeSettings?.show_featured_products) && (
            <HomeFeaturedProducts
              products={productosDestacados}
              onAddToCart={addToCart}
            />
          )}

          {sectionEnabled(storeSettings?.show_categories) && (
            <CategoriesShowcaseCarousel
              groups={productosPorCategoria}
              storeSlug={slug}
            />
          )}

          {combosCategory && (
            <ProvinceCarousel products={productos} category={combosCategory.name} slug={slug} />
          )}

          {sectionEnabled(storeSettings?.show_combos) && (
            <div className="-mt-2 md:-mt-3">
              {storeLoaded && storeId && (
                <StoreCombosSection storeId={storeId} storeSlug={slug} />
              )}
            </div>
          )}

          {sectionEnabled(storeSettings?.show_products) && productos.length > 0 && (
            <div className="mt-2">
              <CatalogFilters key={store?.id} products={catalogProducts} onAddToCart={addToCart} showWeightFilter={showWeightFilter} inset>
                {productosPorCategoria.map((grupo) => (
                  <CategoryProductsSection
                    key={grupo.categoria}
                    title={grupo.categoria}
                    color={grupo.color}
                    products={grupo.productos}
                    onAddToCart={addToCart}
                    storeSlug={slug}
                  />
                ))}
              </CatalogFilters>
            </div>
          )}

          {sectionEnabled(storeSettings?.show_delivery_banner) && (
            <DeliveryBanner />
          )}

          {sectionEnabled(storeSettings?.show_help_card) && (
            <HelpCard
              storeName={store?.name?.trim() || storeSettings?.store_name?.trim()}
              whatsapp={
                storeSettings?.whatsapp ||
                storeSettings?.phone ||
                store?.client_phone
              }
            />
          )}
        </>
      )}
    </main>
    </>
  );
}
