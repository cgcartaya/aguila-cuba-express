"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { CustomsCatalogSelection, CustomsPricing } from "@/lib/shipping/agency-customs-pricing";
import StandardCustomsCatalog from "./StandardCustomsCatalog";
import WfZasCustomsCatalog from "./WfZasCustomsCatalog";

export default function CustomsCatalog({ storeId, transportMode, allowModalities = true, onSelect }: {
  storeId: string;
  transportMode?: string | null;
  allowModalities?: boolean;
  onSelect?: (description: string, amount: number, selection: CustomsCatalogSelection) => void;
}) {
  const [result, setResult] = useState<{ storeId: string; allowModalities: boolean; pricing?: CustomsPricing; error?: string }>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void supabase.rpc("get_agency_customs_pricing", { p_store: storeId, p_allow_modalities: allowModalities }).then(({ data, error }) => {
      if (!active) return;
      setResult(error
        ? { storeId, allowModalities, error: error.message }
        : { storeId, allowModalities, pricing: data as CustomsPricing });
    });
    return () => { active = false; };
  }, [storeId, allowModalities, version]);

  const loaded = result?.storeId === storeId && result.allowModalities === allowModalities ? result : undefined;
  if (loaded?.error) return <div role="alert" className="text-sm text-red-700">
    No se pudieron cargar los aranceles. <button type="button" className="font-semibold underline"
      onClick={() => setVersion(value => value + 1)}>Reintentar</button>
  </div>;
  if (!loaded?.pricing) return <p role="status" className="text-sm">Cargando aranceles…</p>;
  const props = { storeId, pricing: loaded.pricing, onSelect, onSaved: () => setVersion(value => value + 1) };
  return loaded.pricing.useModes
    ? <WfZasCustomsCatalog key={`${storeId}:${transportMode ?? ""}`} transportMode={transportMode} {...props} />
    : <StandardCustomsCatalog key={storeId} {...props} />;
}
