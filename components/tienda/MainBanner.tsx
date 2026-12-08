"use client";

import Image from "next/image";
import Link from "next/link";
import Autoplay from "embla-carousel-autoplay";
import useEmblaCarousel from "embla-carousel-react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { getBannersByStoreId } from "@/lib/services/settings";

import GeneratedBannerSlide from "@/components/tienda/GeneratedBannerSlide";
import type { Banner } from "@/components/admin/settings/types";

type MainBannerProps = {
  storeId?: string;
  storeSlug?: string;
  /**
   * Solo la plantilla Supermercado lo pasa ("carousel"): así los banners
   * marcados para el mosaico no salen también en el carrusel. Sin este
   * prop (plantilla Clásica) se muestran todos, como siempre.
   */
  placement?: "carousel";
  /** Ocupa todo el ancho de su contenedor (plantilla Supermercado). */
  fullWidth?: boolean;
};

function isDefaultStoreSlug(storeSlug?: string) {
  return !storeSlug || storeSlug === "aguila";
}

export function resolveStoreHref(rawHref: string | null | undefined, storeSlug?: string) {
  const href = (rawHref || "").trim();
  const tiendaUrl = isDefaultStoreSlug(storeSlug) ? "/tienda" : `/tienda/${storeSlug}`;

  if (!href) return tiendaUrl;

  if (
    href.startsWith("http://") ||
    href.startsWith("https://") ||
    href.startsWith("mailto:") ||
    href.startsWith("tel:") ||
    href.startsWith("#")
  ) {
    return href;
  }

  if (isDefaultStoreSlug(storeSlug)) return href;

  if (href === "/tienda") return tiendaUrl;
  if (href.startsWith(`/tienda/${storeSlug}/`)) return href;
  if (href.startsWith("/tienda/categorias/")) {
    return href.replace("/tienda/categorias/", `/tienda/${storeSlug}/categorias/`);
  }
  if (href.startsWith("/tienda/producto/")) {
    return href.replace("/tienda/producto/", `/tienda/${storeSlug}/producto/`);
  }
  if (href.startsWith("/tienda/combos/")) {
    return href.replace("/tienda/combos/", `/tienda/${storeSlug}/combos/`);
  }
  if (href.startsWith("/tienda/")) return href;

  return href.startsWith("/") ? href : `${tiendaUrl}/${href}`;
}

export default function MainBanner({ storeId, storeSlug, placement, fullWidth = false }: MainBannerProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [banners, setBanners] = useState<Banner[]>([]);

  const [emblaRef, emblaApi] = useEmblaCarousel(
    { loop: true, align: "center" },
    [
      Autoplay({
        delay: 5000,
        stopOnInteraction: false,
        stopOnMouseEnter: true,
      }),
    ]
  );

  useEffect(() => {
    let mounted = true;

    async function loadBanners() {
      if (!storeId) {
        if (mounted) setBanners([]);
        return;
      }

      const { data, error } = await getBannersByStoreId(storeId);

      if (!mounted) return;

      if (error) {
        console.error("Error cargando banners:", error);
        setBanners([]);
        return;
      }

      const activeBanners =
        data
          ?.filter((banner) => banner.is_active)
          .filter((banner) => !placement || !banner.placement || banner.placement === placement)
          .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)) || [];

      setBanners(activeBanners);
    }

    loadBanners();

    return () => {
      mounted = false;
    };
  }, [storeId, placement]);

  useEffect(() => {
    if (!emblaApi) return;

    const onSelect = () => {
      setSelectedIndex(emblaApi.selectedScrollSnap());
    };

    onSelect();
    emblaApi.on("select", onSelect);

    return () => {
      emblaApi.off("select", onSelect);
    };
  }, [emblaApi]);

  const scrollPrev = useCallback(() => {
    emblaApi?.scrollPrev();
  }, [emblaApi]);

  const scrollNext = useCallback(() => {
    emblaApi?.scrollNext();
  }, [emblaApi]);

  if (banners.length === 0) return null;

  return (
    <section className="relative mx-auto w-full overflow-hidden">
      <div
        ref={emblaRef}
        className={`mx-auto w-full overflow-hidden rounded-2xl md:rounded-3xl ${fullWidth ? "" : "max-w-6xl md:max-w-5xl xl:max-w-[980px]"}`}
      >
        <div className="flex">
          {banners.map((banner, index) => (
            <div key={banner.id} className="min-w-0 flex-[0_0_100%]">
              {banner.layout_type === "template" ? (
                <GeneratedBannerSlide
                  banner={banner}
                  priority={index === 0}
                  storeSlug={storeSlug}
                />
              ) : (
                <Link
                  href={resolveStoreHref(banner.button_link, storeSlug)}
                  className="relative block aspect-[16/9] w-full overflow-hidden rounded-2xl bg-white shadow-sm md:rounded-3xl"
                >
                  <Image
                    src={banner.image_url || "/placeholder-banner.jpg"}
                    alt={banner.title || "Banner promocional"}
                    fill
                    unoptimized
                    priority={index === 0}
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 88vw, 980px"
                    className="bg-white object-contain transition-transform duration-500 hover:scale-[1.01]"
                  />
                </Link>
              )}
            </div>
          ))}
        </div>
      </div>

      {banners.length > 1 && (
        <>
          <button
            type="button"
            onClick={scrollPrev}
            className="absolute left-3 top-1/2 z-20 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-md backdrop-blur md:flex"
            aria-label="Banner anterior"
          >
            <ChevronLeft size={20} />
          </button>

          <button
            type="button"
            onClick={scrollNext}
            className="absolute right-3 top-1/2 z-20 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-md backdrop-blur md:flex"
            aria-label="Siguiente banner"
          >
            <ChevronRight size={20} />
          </button>

          <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 gap-2 rounded-full bg-white/45 px-2 py-1 backdrop-blur">
            {banners.map((banner, index) => (
              <button
                key={banner.id}
                type="button"
                onClick={() => emblaApi?.scrollTo(index)}
                aria-label={`Ir al banner ${index + 1}`}
                className={`h-2 rounded-full transition-all ${
                  selectedIndex === index ? "w-6 bg-[var(--store-accent)]" : "w-2 bg-white/85"
                }`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}