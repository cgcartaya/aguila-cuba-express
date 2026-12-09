import { supabase } from "@/lib/supabase";

/** Deja constancia de que el super admin entró a una tienda. Nunca bloquea la entrada. */
export async function logSuperAdminStoreEntry(storeId: string) {
  try {
    await supabase.rpc("log_super_admin_store_entry", { p_store: storeId });
  } catch {
    // El registro es informativo: si falla, se entra igual.
  }
}
