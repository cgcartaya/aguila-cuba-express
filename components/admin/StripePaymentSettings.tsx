"use client";
import { useState } from "react";
import {
  btn,
  primary,
  input,
  request,
  Webhook,
  type Panel,
  type Direct,
} from "./PaymentControls";
export default function StripePaymentSettings({
  storeId,
  t,
  run,
  data,
  redirect,
  account,
}: Panel & {
  data: Direct;
  redirect: (url: string) => void;
  account: string | null;
}) {
  const [tab, select] = useState(data.mode);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [status, set] = useState<{
    chargesEnabled: boolean;
    warning?: string;
  }>();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(["connect", "direct"] as const).map((m) => (
          <button
            key={m}
            aria-pressed={tab === m}
            className={tab === m ? primary : btn}
            onClick={() => select(m)}
          >
            {m === "direct"
              ? t("Cuenta propia", "Own account")
              : "Stripe Connect"}
            {m === data.mode ? " ✓" : ""}
          </button>
        ))}
      </div>
      {tab === "connect" ? (
        <>
          <p>
            {t(
              "La plataforma aplica las comisiones configuradas para la tienda. Stripe cobra sus propias tarifas.",
              "The platform applies your store’s configured fees. Stripe charges its own fees.",
            )}
          </p>
          <p>
            {account || t("Sin autorización", "Not authorized")} ·{" "}
            {status && !status.warning
              ? status.chargesEnabled
                ? t("Cobros habilitados", "Charges enabled")
                : t("Cobros no habilitados", "Charges disabled")
              : t("Pendiente de verificar", "Pending verification")}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className={btn}
              onClick={() =>
                run(async () =>
                  redirect((await request(storeId, "connect", {})).url),
                )
              }
            >
              {account ? t("Administrar", "Manage") : t("Conectar", "Connect")}
            </button>
            {account && (
              <>
                <button
                  className={btn}
                  onClick={() =>
                    run(async () => set(await request(storeId, "connect")))
                  }
                >
                  {t("Verificar conexión", "Verify connection")}
                </button>
                <button
                  className={btn}
                  onClick={() => {
                    if (
                      confirm(
                        t(
                          "¿Quitar la cuenta? Puede interrumpir los cobros de Stripe.",
                          "Remove account? Stripe payments could stop.",
                        ),
                      )
                    )
                      run(async () => {
                        await request(storeId, "connect", {}, "DELETE");
                        set(undefined);
                      });
                  }}
                >
                  {t("Desconectar", "Disconnect")}
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <p>
            {t(
              "Cobras directamente sin comisión automática de Connect. Usa claves del mismo entorno. Los campos vacíos conservan los secretos guardados.",
              "You collect directly without automatic Connect fees. Use keys from the same environment. Empty fields keep saved secrets.",
            )}
          </p>
          <p>
            {data.directConfigured
              ? t(
                  "Guardada. Verifica con un pedido de prueba.",
                  "Saved. Verify with a test order.",
                )
              : t("Faltan credenciales", "Missing credentials")}
          </p>
          <label className="block">
            Developers → API keys · Secret key
            <input
              className={input}
              type="password"
              autoComplete="new-password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <p>Workbench → Webhooks → checkout.session.completed</p>
          <Webhook
            t={t}
            url={location.origin + "/api/webhooks/stripe-direct/" + storeId}
          />
          <label className="block">
            Signing secret
            <input
              className={input}
              type="password"
              autoComplete="new-password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
          <button
            className={btn}
            disabled={!key.trim() && !secret.trim()}
            onClick={() => {
              if (
                confirm(
                  t(
                    "¿Actualizar las claves de Stripe?",
                    "Update Stripe credentials?",
                  ),
                )
              )
                run(async () => {
                  await request(storeId, "direct", {
                    secretKey: key.trim(),
                    webhookSecret: secret.trim(),
                  });
                  setKey("");
                  setSecret("");
                });
            }}
          >
            {t("Guardar claves", "Save keys")}
          </button>
        </>
      )}
      {tab !== data.mode && (
        <button
          className={primary}
          disabled={
            tab === "direct"
              ? !data.directConfigured
              : !account || !status?.chargesEnabled || !!status.warning
          }
          onClick={() => {
            if (
              confirm(
                t(
                  "¿Cambiar la modalidad para los cobros Stripe?",
                  "Change mode for Stripe charges?",
                ),
              )
            )
              run(async () => {
                await request(storeId, "direct", { mode: tab });
              });
          }}
        >
          {t("Usar esta modalidad", "Use this mode")}
        </button>
      )}
    </div>
  );
}
