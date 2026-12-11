import Link from "next/link";
import { Check } from "lucide-react";

type Props = {
  step: 1 | 2 | 3;
  includeDelivery?: boolean;
  onStepClick: (step: 1 | 2 | 3) => void;
};

const STEPS: Array<{ id: 1 | 2 | 3; label: string }> = [
  { id: 1, label: "Tus datos" },
  { id: 2, label: "Entrega" },
  { id: 3, label: "Pago" },
];

type DistanceStage = "cart" | "delivery" | "payment" | "confirmation";
const DISTANCE_STAGES: { id: DistanceStage; label: string }[] = [
  { id: "cart", label: "Carrito" },
  { id: "delivery", label: "Entrega" },
  { id: "payment", label: "Pago" },
  { id: "confirmation", label: "Confirmación" },
];

export function DistanceCheckoutSteps({ current, cartUrl, onEditDelivery }: {
  current: DistanceStage;
  cartUrl: string;
  onEditDelivery?: () => void;
}) {
  const stageClass = "block w-full rounded-xl px-1 py-2 text-center text-[11px] font-bold sm:px-4 sm:text-sm";
  const linkClass = `${stageClass} text-[var(--store-accent)] hover:bg-slate-100`;
  return (
    <nav aria-label="Progreso de compra" className="mb-6">
      <ol className="grid grid-cols-[1fr_1fr_0.8fr_1.5fr] gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 sm:grid-cols-4 sm:gap-2">
        {DISTANCE_STAGES.map(({ id, label }) => (
          <li key={id} aria-current={id === current ? "step" : undefined}>
            {id === current ? (
              <span className={`${stageClass} bg-[var(--store-accent)] text-white`}>{label}</span>
            ) : id === "cart" ? (
              <Link href={cartUrl} className={linkClass}>{label}</Link>
            ) : id === "delivery" && onEditDelivery ? (
              <button type="button" onClick={onEditDelivery} className={linkClass}>{label}</button>
            ) : (
              <span className={`${stageClass} text-slate-500`}>{label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function CheckoutSteps({ step, onStepClick, includeDelivery = true }: Props) {
  const steps = includeDelivery ? STEPS : STEPS.filter(({ id }) => id !== 2);
  return (
    <div className="mb-6 flex items-center gap-2 sm:gap-3">
      {steps.map((item, index) => {
        const isDone = item.id < step;
        const isCurrent = item.id === step;
        const isClickable = item.id <= step;

        return (
          <div key={item.id} className="flex flex-1 items-center gap-2 sm:gap-3">
            <button
              type="button"
              disabled={!isClickable}
              onClick={() => isClickable && onStepClick(item.id)}
              className={`flex shrink-0 items-center gap-2 rounded-full px-3 py-2 text-xs font-black transition sm:px-4 sm:text-sm ${
                isCurrent
                  ? "bg-[#061b3a] text-white shadow-md"
                  : isDone
                    ? "bg-blue-50 text-blue-700 hover:bg-blue-100"
                    : "bg-slate-100 text-slate-400"
              } ${isClickable ? "cursor-pointer" : "cursor-default"}`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${
                  isCurrent
                    ? "bg-white/20"
                    : isDone
                      ? "bg-blue-600 text-white"
                      : "bg-slate-200"
                }`}
              >
                {isDone ? <Check size={12} /> : index + 1}
              </span>
              <span className="hidden sm:inline">{item.label}</span>
            </button>

            {index < steps.length - 1 && (
              <div
                className={`h-[2px] flex-1 rounded-full ${
                  item.id < step ? "bg-blue-300" : "bg-slate-100"
                }`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
