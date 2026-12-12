"use client";
import { useState } from "react";
import {
  btn,
  primary,
  input,
  request,
  type Square,
  type Panel,
} from "./PaymentControls";

export default function SquarePaymentSettings({
  storeId,
  t,
  run,
  data,
  redirect,
}: Panel & { data: Square; redirect: (url: string) => void }) {
  const [locations, set] = useState<{ id: string; name: string }[]>();
  const [environment, env] = useState("sandbox");
  const connection = data.connection;
  const action = (action: string, locationId?: string) =>
    run(async () => {
      const result = await request(storeId, "square", {
        action,
        locationId,
        environment,
      });
      if (result.url) redirect(result.url);
      if (result.locations || action === "disconnect") set(result.locations);
    });
  return (
    <div className="space-y-4">
      {connection ? (
        <>
          <p>
            {connection.status === "connected"
              ? t("Autorizada", "Authorized")
              : t("Revocación pendiente", "Revocation pending")}{" "}
            · {connection.merchantName} · {connection.environment}
          </p>
          <p>Merchant ID · {connection.merchantId}</p>
          <p>
            {t("Ubicación", "Location")} · {connection.locationId || "—"}
          </p>
          {connection.lastVerifiedAt && (
            <p>
              {t("Última verificación", "Last verified")} ·{" "}
              {new Date(connection.lastVerifiedAt).toLocaleString()}
            </p>
          )}
          {locations &&
            connection.locationId &&
            !locations.some((item) => item.id === connection.locationId) && (
              <p role="alert">
                {t(
                  "La ubicación guardada no está disponible. Elige otra antes de cobrar.",
                  "The saved location is unavailable. Choose another before accepting payments.",
                )}
              </p>
            )}
          {locations?.length === 0 && (
            <p>
              {t(
                "Sin ubicaciones aptas para cobrar en USD.",
                "No eligible USD locations.",
              )}
            </p>
          )}
          {!!locations?.length && (
            <label className="block">
              {t("Ubicaciones disponibles", "Available locations")}
              <select
                className={input}
                value={connection.locationId || ""}
                onChange={(e) => {
                  if (confirm(t("¿Cambiar ubicación?", "Change location?")))
                    action("location", e.target.value);
                }}
              >
                <option value="" disabled>
                  —
                </option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              className={primary}
              disabled={connection.status !== "connected"}
              onClick={() => action("verify")}
            >
              {t("Verificar conexión", "Verify connection")}
            </button>
            <button
              className={btn}
              onClick={() => {
                if (
                  confirm(
                    t(
                      "¿Revocar el acceso de esta tienda a Square?",
                      "Revoke this store’s Square access?",
                    ),
                  )
                )
                  action("disconnect");
              }}
            >
              {t("Desconectar", "Disconnect")}
            </button>
          </div>
        </>
      ) : (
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
                {t("Producción", "Production")}
              </option>
            </select>
          </label>
          <button className={primary} onClick={() => action("connect")}>
            {t("Conectar mi cuenta Square", "Connect my Square account")}
          </button>
        </>
      )}
    </div>
  );
}
