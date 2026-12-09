import type { ZasCustomsValue } from "./wf-zas-customs-data";

export type CustomsCatalogSelection = {
  article: string;
  quantity: number;
  mode?: "air" | "sea" | "express";
};

export type CustomsPricing = {
  parentName: string | null;
  useModes: boolean;
  canEdit: boolean;
  prices: { article: string; mode?: string; parentPrice: ZasCustomsValue; ownPrice: number | "restricted" | null }[];
};

export function effectiveCustomsPrice(own: ZasCustomsValue, parent: ZasCustomsValue): ZasCustomsValue {
  if (own === "restricted" || parent === "restricted") return "restricted";
  if (typeof own === "number" && typeof parent === "number") return Math.max(own, parent);
  return own ?? parent;
}
