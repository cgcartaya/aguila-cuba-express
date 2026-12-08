export type Product = {
  id: string;
  sku?: string | null;
  name: string;
  category: string;
  description?: string | null;
  price: number;
  compare_at_price?: number | null;
  weight?: number | null;
  weight_unit?: "g" | "lb" | "kg" | null;
  platform_fee_exempt?: boolean | null;

  stock: number;
  image_url?: string | null;
  tag?: string | null;
  is_active: boolean;
  combo_only?: boolean;
  created_at?: string;
  category_sort_order?: number | null;
  is_category_featured?: boolean | null;
  is_home_featured?: boolean | null;
  home_featured_order?: number | null;
  home_featured_label?: string | null;
  minimum_order_exempt?: boolean | null;
  delivery_included?: boolean | null;
  max_quantity_per_order?: number | null;
  product_price_tiers?: Array<{
    min_quantity: number;
    unit_price: number;
  }> | null;
  product_images?: ProductImage[] | null;
};

export type ProductImage = {
  id: string;
  product_id: string;
  image_url: string;
  storage_path?: string | null;
  is_main: boolean;
  position: number;
  created_at?: string;
  category_sort_order?: number | null;
  is_category_featured?: boolean | null;
};