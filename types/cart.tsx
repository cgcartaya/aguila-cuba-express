/* =========================================================
   PRODUCTOS NORMALES
========================================================= */

export type Product = {
  id: string | number;
  name: string;
  price: number;
  /** Precio anterior (sin comisión); se muestra tachado si es mayor que price. */
  compare_at_price?: number | null;
  weight?: number | null;
  weight_unit?: "g" | "lb" | "kg" | null;
  platform_fee_exempt?: boolean | null;

  image_url?: string | null;
  category?: string | null;
  description?: string | null;
  stock?: number | null;
  is_active?: boolean;
  tag?: string | null;

  is_home_featured?: boolean | null;
  home_featured_order?: number | null;
  home_featured_label?: string | null;

  minimum_order_exempt?: boolean | null;
  delivery_included?: boolean | null;
  delivery_provinces?: string[] | null;

  /* =======================================================
     FASE 7 - REGLAS DE COMPRA
  ======================================================= */

  max_quantity_per_order?: number | null;

  product_price_tiers?: Array<{
    min_quantity: number;
    unit_price: number;
  }> | null;

  /* Promedio y cantidad de reseñas aprobadas — denormalizado en
     `products` vía trigger, ver sql/migration_product_reviews.sql. */
  rating_avg?: number | null;
  rating_count?: number | null;
};

/* =========================================================
   COMBOS
========================================================= */

export type Combo = {
  id: string;
  name: string;
  price: number;

  image_url?: string | null;
};

/* =========================================================
   ITEM DEL CARRITO
========================================================= */

export type CartItem = {
  category?: string | null;
  id: string;
  name: string;

  /**
   * Precio unitario efectivo para la cantidad actual.
   */
  price: number;
  weight?: number | null;
  weight_unit?: "g" | "lb" | "kg" | null;
  platform_fee_exempt?: boolean | null;


  /**
   * Precio normal antes de aplicar una escala por cantidad.
   */
  base_price?: number;

  image_url: string;
  quantity: number;

  /* stock actual del producto */
  stock?: number;

  max_quantity_per_order?: number | null;

  product_price_tiers?: Array<{
    min_quantity: number;
    unit_price: number;
  }>;

  minimum_order_exempt?: boolean | null;
  delivery_included?: boolean | null;

  type: "product" | "combo";
};
