import type { ComponentType, ReactNode } from "react";

/**
 * Lista vacía con icono, explicación y, si aplica, la acción para empezar.
 */
export default function EmptyState({ icon: Icon, title, description, action, className = "" }: {
  icon: ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return <div className={"admin-page-enter flex flex-col items-center rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center " + className}>
    <span className="grid h-16 w-16 place-items-center rounded-2xl bg-slate-100 text-slate-400">
      <Icon size={30} strokeWidth={1.75} aria-hidden="true" />
    </span>
    <h2 className="mt-4 text-lg font-black text-slate-900">{title}</h2>
    {description && <p className="mt-1 max-w-md text-sm text-slate-500">{description}</p>}
    {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
  </div>;
}
