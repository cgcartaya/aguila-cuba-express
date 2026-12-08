"use client";

/* =========================================================
   MOSAICO DE BANNERS · PLANTILLA SUPERMERCADO

   4 espacios: 1 y 4 altos (600×400), 2 y 3 bajos (600×190).
   Cada tienda sube su imagen para cada espacio en Admin →
   Banners ("Dónde se muestra"). Un espacio vacío se rellena
   solo con una categoría de la tienda, su foto y sus colores,
   para que la portada nunca se vea incompleta.
========================================================= */

import Image from "next/image";
import Link from "next/link";

import type { Banner, BannerPlacement } from "@/components/admin/settings/types";
import {
  getReadableTextColor,
  getStoreDarkColor,
} from "@/lib/storefront/store-accent";

export type MosaicFallback = {
  title: string;
  subtitle: string;
  href: string;
  imageUrl: string | null;
};

type Props = {
  banners: Banner[];
  fallbacks: MosaicFallback[];
  primaryColor?: string | null;
  secondaryColor?: string | null;
  resolveHref: (href?: string | null) => string;
};

const SLOTS: Array<{ placement: BannerPlacement; className: string; tall: boolean }> = [
  { placement: "mosaic_1", className: "md:row-span-2", tall: true },
  { placement: "mosaic_2", className: "", tall: false },
  { placement: "mosaic_4", className: "md:row-span-2", tall: true },
  { placement: "mosaic_3", className: "", tall: false },
];

export default function BannerMosaic({ banners, fallbacks, primaryColor, secondaryColor, resolveHref }: Props) {
  const tones = [
    { bg: getStoreDarkColor(primaryColor), fg: "#ffffff" },
    { bg: primaryColor || "#061b3a", fg: getReadableTextColor(primaryColor) },
    { bg: secondaryColor || "#2d6cff", fg: getReadableTextColor(secondaryColor) },
    { bg: "#f1f5f9", fg: "#0f172a" },
  ];

  let fallbackIndex = 0;
  const tiles = SLOTS.map((slot, index) => {
    const banner = banners.find((item) => item.placement === slot.placement && item.image_url);
    if (banner) return { slot, banner, fallback: null, tone: tones[index] };
    const fallback = fallbacks[fallbackIndex++] || null;
    return { slot, banner: null, fallback, tone: tones[index] };
  }).filter((tile) => tile.banner || tile.fallback);

  if (tiles.length === 0) return null;

  return (
    <section
      aria-label="Promociones"
      className="grid grid-cols-2 gap-3 md:grid-cols-3 md:grid-rows-[190px_190px] md:gap-4"
    >
      {tiles.map(({ slot, banner, fallback, tone }) =>
        banner ? (
          <Link
            key={slot.placement}
            href={resolveHref(banner.button_link)}
            className={`relative block overflow-hidden rounded-xl bg-slate-100 ${slot.tall ? "aspect-[3/2] md:aspect-auto" : "aspect-[3/1] md:aspect-auto"} ${slot.className}`}
          >
            <Image
              src={banner.image_url || ""}
              alt={banner.title || "Promoción"}
              fill
              unoptimized
              sizes="(max-width: 768px) 50vw, 400px"
              className="object-cover transition-transform duration-500 hover:scale-[1.02]"
            />
          </Link>
        ) : fallback ? (
          <Link
            key={slot.placement}
            href={fallback.href}
            className={`relative flex overflow-hidden rounded-xl p-4 md:p-5 ${slot.tall ? "min-h-[150px] md:min-h-0" : "min-h-[110px] md:min-h-0"} ${slot.className}`}
            style={{ backgroundColor: tone.bg, color: tone.fg }}
          >
            <div className="relative z-10 flex max-w-[60%] flex-col justify-end gap-1">
              <p className="text-lg font-extrabold leading-tight md:text-2xl">{fallback.title}</p>
              <p className="text-xs font-semibold opacity-90 md:text-sm">{fallback.subtitle}</p>
            </div>
            {fallback.imageUrl && (
              <div
                className={`absolute right-3 aspect-square overflow-hidden rounded-lg bg-white shadow-sm ${
                  slot.tall ? "top-3 w-[42%] md:right-4 md:top-4 md:w-[48%]" : "bottom-3 top-3"
                }`}
              >
                <Image
                  src={fallback.imageUrl}
                  alt=""
                  fill
                  sizes="160px"
                  className="object-contain p-2"
                />
              </div>
            )}
          </Link>
        ) : null
      )}
    </section>
  );
}
