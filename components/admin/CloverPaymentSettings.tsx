"use client";
import { useState } from "react";
import {
  Webhook,
  btn,
  primary,
  input,
  request,
  type Clover,
  type Panel,
} from "./PaymentControls";

export default function CloverPaymentSettings({
  storeId,
  t,
  run,
  data,
  activate,
  active,
  restricted,
}: Panel & {
  data: Clover;
  activate: () => void;
  restricted: boolean;
  active: boolean;
}) {
  const [step, next] = useState(0);
  const [merchantId, merchant] = useState(data.merchantId);
  const [pageConfigUuid, page] = useState(data.pageConfigUuid || "");
  const [environment, env] = useState(
    data.merchantId ? data.environment : "sandbox",
  );
  const [privateToken, token] = useState("");
  const [webhookSecret, secret] = useState("");
  const [reachable, probe] = useState<boolean>();
  const url = window.location.origin + "/api/webhooks/clover/" + storeId;
  const titles = [
    t("Prepara tu cuenta", "Prepare your account"),
    t("Credenciales", "Credentials"),
    "Webhook",
    t("Verifica la configuración", "Check setup"),
    t("Activa Clover", "Activate Clover"),
  ];
  const hint = data.configured
    ? t("Vacío conserva el valor guardado", "Leave blank to keep saved value")
    : "";
  const valid =
    /^[a-zA-Z0-9]{8,64}$/.test(merchantId.trim()) &&
    (!pageConfigUuid.trim() ||
      /^[a-zA-Z0-9]{8,64}$/.test(pageConfigUuid.trim())) &&
    (data.configured || !!privateToken.trim());
  function save() {
    if (
      !confirm(
        t(
          "¿Guardar en esta tienda? Si Clover está habilitado, los cambios también afectan los envíos.",
          "Save for this store? If Clover is enabled, changes affect shipments too.",
        ),
      )
    )
      return;
    run(async () => {
      await request(storeId, "clover", {
        merchantId,
        pageConfigUuid,
        environment,
        privateToken,
        webhookSecret,
      });
      token("");
      secret("");
      probe(undefined);
      next(3);
    });
  }
  return (
    <div className="space-y-4">
      <progress
        aria-label="Clover"
        className="w-full accent-teal-700"
        value={step + 1}
        max={5}
      />
      <h3 className="text-lg font-bold">
        {step + 1}/5 · {titles[step]}
      </h3>
      {step === 0 && (
        <>
          <p>
            {t(
              "Necesitas acceso de administrador, Hosted Checkout habilitado y las claves del mismo comercio y entorno.",
              "You need admin access, Hosted Checkout and keys for the same merchant and environment.",
            )}
          </p>
          <a
            className="font-bold text-teal-800 underline"
            target="_blank"
            rel="noreferrer"
            href="https://www.clover.com/dashboard"
          >
            {t("Abrir Clover", "Open Clover")} ↗
          </a>
        </>
      )}
      {step === 1 && (
        <>
          <label className="block">
            {t("Entorno", "Environment")}
            <select
              className={input}
              value={environment}
              onChange={(e) => env(e.target.value)}
            >
              <option value="sandbox">Sandbox</option>
              <option value="production">
                {t("Producción · dinero real", "Production · real money")}
              </option>
            </select>
          </label>
          <label className="block">
            Merchant ID ·{" "}
            {t(
              "Datos del comercio, 8 a 64 letras o números",
              "Merchant details, 8–64 letters or digits",
            )}
            <input
              className={input}
              value={merchantId}
              onChange={(e) => merchant(e.target.value)}
            />
          </label>
          <label className="block">
            Private Ecommerce Token · Settings → Ecommerce → Hosted Checkout
            <input
              type="password"
              autoComplete="new-password"
              className={input}
              value={privateToken}
              placeholder={hint}
              onChange={(e) => token(e.target.value)}
            />
          </label>
          <label className="block">
            Hosted Checkout ID ·{" "}
            {t(
              "opcional, al final de la URL de edición tras /configs/",
              "optional, at the end of the edit URL after /configs/",
            )}
            <input
              className={input}
              value={pageConfigUuid}
              onChange={(e) => page(e.target.value)}
            />
          </label>
        </>
      )}
      {step === 2 && (
        <>
          <p>Settings → Ecommerce → Hosted Checkout → Webhook URL</p>
          <Webhook t={t} url={url} />
          <p>
            {t(
              "Pega la URL en la misma página, genera el secreto y guarda. Deja Redirect URLs vacías para que cada pedido o envío indique su regreso. Usa Test URL para comprobar el acceso.",
              "Paste on the same page, generate the secret and save. Leave Redirect URLs blank for per-order and shipment returns. Use Test URL to check access.",
            )}
          </p>
          <label className="block">
            Signing Secret
            <input
              className={input}
              type="password"
              autoComplete="new-password"
              value={webhookSecret}
              placeholder={hint}
              onChange={(e) => secret(e.target.value)}
            />
          </label>
        </>
      )}
      {step === 3 && (
        <>
          <p>
            {data.configured
              ? t(
                  "Credenciales guardadas. Verificación del token pendiente.",
                  "Credentials saved. Token verification pending.",
                )
              : t("Faltan credenciales.", "Missing credentials.")}
          </p>
          <button
            className={btn}
            onClick={() =>
              run(async () => {
                const response = await fetch(url, { cache: "no-store" });
                probe(response.ok && (await response.json()).ok === true);
              })
            }
          >
            {t("Comprobar URL", "Check URL")}
          </button>
          <p role="status">
            {reachable === undefined
              ? t("URL sin comprobar", "URL unchecked")
              : reachable
                ? t(
                    "URL accesible desde este navegador",
                    "URL reachable from this browser",
                  )
                : t("URL inaccesible", "URL unreachable")}
          </p>
          <p>
            {t(
              "Test URL no valida la firma. No hay una prueba del token sin crear una sesión en esta integración. Para validar la firma y confirmar el pago, completa un pedido Sandbox y compara el pago aprobado con el pedido pagado.",
              "Test URL does not validate signatures. This integration cannot test the token without creating a session. To validate the signature and confirm settlement, complete a Sandbox order and match the approved payment with the paid order.",
            )}
          </p>
        </>
      )}
      {step === 4 && (
        <p>
          {data.merchantId} · {data.environment} ·{" "}
          {t(
            "También habilita Clover para envíos compatibles. Conserva las otras conexiones.",
            "Also enables Clover for supported shipments. Keeps other connections.",
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {step > 0 && (
          <button className={btn} onClick={() => next(step - 1)}>
            {t("Atrás", "Back")}
          </button>
        )}
        {step === 2 ? (
          <button
            className={primary}
            disabled={!data.configured && !webhookSecret.trim()}
            onClick={save}
          >
            {t("Guardar credenciales", "Save credentials")}
          </button>
        ) : step === 4 ? (
          <button
            className={primary}
            disabled={active || restricted}
            onClick={activate}
          >
            {restricted
              ? t("No disponible", "Unavailable")
              : active
                ? t("Activa", "Active")
                : t("Activar Clover", "Activate Clover")}
          </button>
        ) : (
          <button
            className={primary}
            disabled={
              (step === 1 && !valid) || (step === 3 && !data.configured)
            }
            onClick={() => next(step + 1)}
          >
            {t("Continuar", "Continue")}
          </button>
        )}
        {step === 0 && data.configured && (
          <button className={btn} onClick={() => next(3)}>
            {t("Verificar", "Verify")}
          </button>
        )}
      </div>
    </div>
  );
}
