"use client";

/* =========================================================
   MOSAICO DE BANNERS · PLANTILLA SUPERMERCADO

   4 espacios: 1 y 4 altos (660×790, vertical), 2 y 3 bajos (660×380).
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
  { placement: "mosaic_3", className: "md:order-last", tall: false },
  { placement: "mosaic_4", className: "max-md:hidden md:row-span-2", tall: true },
];

export default function BannerMosaic({ banners, fallbacks, primaryColor, secondaryColor, resolveHref }: Props) {
  const tones = [
    { bg: getStoreDarkColor(primaryColor), fg: "#ffffff" },
    { bg: primaryColor || "#061b3a", fg: getReadableTextColor(primaryColor) },
    { bg: "#f1f5f9", fg: "#0f172a" },
    { bg: secondaryColor || "#2d6cff", fg: getReadableTextColor(secondaryColor) },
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
      className="grid grid-cols-1 gap-2 md:grid-cols-3 md:grid-rows-[190px_190px] md:gap-4"
    >
      {tiles.map(({ slot, banner, fallback, tone }) =>
        banner ? (
          <Link
            key={slot.placement}
            href={resolveHref(banner.button_link)}
            className={`relative block overflow-hidden rounded-xl bg-slate-100 md:aspect-auto ${slot.className} ${slot.tall ? "aspect-[6/5]" : "aspect-[5/2]"}`}
          >
            <Image
              src={banner.image_url || ""}
              alt={banner.title || "Promoción"}
              fill
              unoptimized
              sizes="(min-width: 768px) 400px, 100vw"
              className="object-cover object-top transition-transform duration-500 md:object-center md:hover:scale-[1.02]"
            />
          </Link>
        ) : fallback ? (
          <Link
            key={slot.placement}
            href={fallback.href}
            className={`relative flex min-h-[150px] flex-col justify-between overflow-hidden rounded-xl p-3 md:min-h-0 md:p-5 ${slot.className}`}
            style={{ backgroundColor: tone.bg, color: tone.fg }}
          >
            <p className="relative z-10 max-w-[60%] hyphens-auto text-base font-extrabold leading-tight [overflow-wrap:anywhere] md:max-w-[50%] md:text-lg">
              {fallback.title}
            </p>
            <span className="relative z-10 inline-flex w-fit items-center rounded-full border border-current px-3 py-1 text-xs font-semibold opacity-90">
              {fallback.subtitle}
            </span>
            {fallback.imageUrl && (
              <div
                className={`absolute right-3 top-1/2 aspect-square -translate-y-1/2 overflow-hidden rounded-lg bg-white shadow-sm ${
                  slot.tall ? "w-[32%] md:right-5 md:w-[46%]" : "w-[32%] md:right-4 md:h-[78%] md:w-auto"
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
