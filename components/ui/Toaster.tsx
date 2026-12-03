"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useSyncExternalStore } from "react";
import { dismissToast, getServerToasts, getToasts, subscribeToasts, type ToastTone } from "@/lib/ui/toast";

const tones: Record<ToastTone, { icon: typeof Info; ring: string; iconColor: string }> = {
  success: { icon: CheckCircle2, ring: "ring-emerald-200", iconColor: "text-emerald-600" },
  error: { icon: XCircle, ring: "ring-red-200", iconColor: "text-red-600" },
  info: { icon: Info, ring: "ring-slate-200", iconColor: "text-sky-600" },
};

/** Pila de avisos flotantes. Montar una sola vez por layout. */
export default function Toaster() {
  const toasts = useSyncExternalStore(subscribeToasts, getToasts, getServerToasts);
  const reduce = useReducedMotion();

  return <div aria-live="polite" aria-atomic="false"
    className="pointer-events-none fixed inset-x-3 bottom-[calc(6.5rem+env(safe-area-inset-bottom,0px))] z-[100] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:items-end xl:bottom-5 print:hidden">
    <AnimatePresence initial={false}>
      {toasts.map(item => {
        const tone = tones[item.tone];
        const Icon = tone.icon;
        return <motion.div key={item.id} layout={!reduce}
          role={item.tone === "error" ? "alert" : "status"}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, x: 24, transition: { duration: 0.15 } }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className={"pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-lg shadow-slate-900/10 ring-1 " + tone.ring}>
          <Icon size={18} className={"mt-0.5 shrink-0 " + tone.iconColor} aria-hidden="true" />
          <p className="min-w-0 flex-1 whitespace-pre-line break-words">{item.message}</p>
          <button type="button" onClick={() => dismissToast(item.id)} aria-label="Cerrar aviso"
            className="-mr-1 rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700">
            <X size={15} />
          </button>
        </motion.div>;
      })}
    </AnimatePresence>
  </div>;
}
