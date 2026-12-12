"use client";
import { useState } from "react";
import { Copy } from "lucide-react";
import { supabase } from "@/lib/supabase";

export const endpoint = {
  square: "payment-settings/square",
  clover: "shipping-settings/clover",
  connect: "shipping-settings/stripe-connect",
  direct: "shipping-settings/stripe-direct",
};
export type Provider = "square" | "clover" | "stripe";
export type Translate = (es: string, en: string) => string;
export type Run = (work: () => Promise<void>) => void;
export type Panel = { storeId: string; t: Translate; run: Run };
export type Clover = {
  configured: boolean;
  enabled: boolean;
  environment: string;
  merchantId: string;
  pageConfigUuid: string;
  reviews: {
    id: string;
    target_id: string;
    total_cents: number;
    payment_id: string;
  }[];
};
export type Square = {
  provider: Provider | null;
  restricted: boolean;
  stripeReady: boolean;
  stripeAccount: string | null;
  stripeEnvironment: string | null;
  squareReady: boolean;
  connection: null | {
    environment: string;
    merchantName: string;
    merchantId: string;
    locationId: string | null;
    status: string;
    lastVerifiedAt: string | null;
  };
  reviews: {
    order_id: string;
    amount_cents: number;
    payment_id: string | null;
  }[];
  diagnostics: {
    pending: (number | null)[];
    review: (number | null)[];
    failed: number | null;
    paidClover: number | null;
    stripePending: number | null;
    lastSquare: string | null;
  };
};
export type Direct = { mode: "connect" | "direct"; directConfigured: boolean };
export const btn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50";
export const primary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50";
export const input =
  "mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white p-3 text-base";
export async function request(
  storeId: string,
  path: keyof typeof endpoint,
  body?: object,
  method = body ? "POST" : "GET",
) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw Error();
  const response = await fetch(
    "/api/admin/" + endpoint[path] + "?store_id=" + encodeURIComponent(storeId),
    {
      method,
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + data.session.access_token,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify({ ...body, store_id: storeId }) : undefined,
    },
  );
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
export function Webhook({ url, t }: { url: string; t: Translate }) {
  const [message, set] = useState("");
  return (
    <div className="space-y-2 rounded-xl bg-slate-100 p-4">
      <code className="block select-all break-all text-xs">{url}</code>
      <button
        className={btn}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            set(t("Copiada", "Copied"));
          } catch {
            set(
              t(
                "Selecciona la URL y cópiala manualmente.",
                "Select and copy the URL manually.",
              ),
            );
          }
        }}
      >
        <Copy size={16} />
        {t("Copiar URL", "Copy URL")}
      </button>{" "}
      <span role="status">{message}</span>
    </div>
  );
}
