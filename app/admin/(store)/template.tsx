import type { ReactNode } from "react";

/** Fundido corto al entrar a cada página del panel (solo opacidad). */
export default function StoreAdminTemplate({ children }: { children: ReactNode }) {
  return <div className="admin-page-enter">{children}</div>;
}
