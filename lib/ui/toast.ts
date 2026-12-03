/**
 * Avisos flotantes del panel. Se llaman desde cualquier sitio:
 *   toast.success("Factura guardada")
 *   toast.error("No se pudo guardar")
 * El componente <Toaster /> (montado una vez en app/admin/layout.tsx) los muestra.
 */
export type ToastTone = "success" | "error" | "info";
export type ToastItem = { id: number; tone: ToastTone; message: string };

const MAX_VISIBLE = 4;
const DURATION: Record<ToastTone, number> = { success: 3500, info: 5000, error: 7000 };

let items: ToastItem[] = [];
let sequence = 0;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const listener of listeners) listener();
}

export function dismissToast(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  items = items.filter(item => item.id !== id);
  emit();
}

function push(tone: ToastTone, message: string) {
  const text = message.trim();
  if (!text) return 0;
  // El mismo aviso repetido seguido no se apila: se reinicia su tiempo.
  const repeated = items.find(item => item.tone === tone && item.message === text);
  const id = repeated?.id ?? ++sequence;
  if (!repeated) items = [...items, { id, tone, message: text }].slice(-MAX_VISIBLE);
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => dismissToast(id), DURATION[tone]));
  emit();
  return id;
}

export const toast = {
  success: (message: string) => push("success", message),
  error: (message: string) => push("error", message),
  info: (message: string) => push("info", message),
};

export function subscribeToasts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getToasts() {
  return items;
}

const empty: ToastItem[] = [];
export function getServerToasts() {
  return empty;
}
