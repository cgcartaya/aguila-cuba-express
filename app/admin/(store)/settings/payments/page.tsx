"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowLeft,
  Activity,
  Store,
  ArrowRightLeft,
  ChevronRight,
} from "lucide-react";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import CloverPaymentSettings from "@/components/admin/CloverPaymentSettings";
import SquarePaymentSettings from "@/components/admin/SquarePaymentSettings";
import StripePaymentSettings from "@/components/admin/StripePaymentSettings";
import {
  request,
  btn,
  primary,
  type Provider,
  type Square,
  type Clover,
  type Direct,
  type Translate,
} from "@/components/admin/PaymentControls";

export default function PaymentsPage() {
  const access = useAdminAccess(),
    selected = useStore();
  const store = access.isSuperAdmin ? selected.store : access.store;
  if (access.loading || selected.loading) return <p role="status">…</p>;
  return store?.id ? (
    <Center key={store.id} storeId={store.id} name={store.name} />
  ) : (
    <p>Selecciona una tienda / Select a store</p>
  );
}
async function load(id: string) {
  const [square, clover, direct]: [Square, Clover, Direct] = await Promise.all([
    request(id, "square"),
    request(id, "clover"),
    request(id, "direct"),
  ]);
  return { square, clover, direct };
}
function Center({ storeId, name }: { storeId: string; name: string }) {
  const [en, language] = useState(false);
  const t: Translate = (es, enText) => (en ? enText : es);
  const [data, update] = useState<Awaited<ReturnType<typeof load>>>();
  const [panel, open] = useState<Provider | "switch">();
  const [message, say] = useState("");
  const [busy, setBusy] = useState(true);
  const mounted = useRef(false);
  const lock = useRef(false);
  useEffect(() => {
    let current = true;
    mounted.current = true;
    void load(storeId)
      .then((value) => {
        if (!current) return;
        update(value);
        const result = new URLSearchParams(location.search).get("square");
        if (result) {
          open("square");
          if (["cancelled", "invalid", "error"].includes(result))
            say("Autorización incompleta / Authorization incomplete");
        }
      })
      .catch(() => {
        if (current)
          say("No se pudo consultar la tienda / Could not load store");
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [storeId]);
  async function run(work: () => Promise<void>, selection?: Provider | null) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    say("");
    try {
      await work();
      if (!mounted.current) return;
      if (selection !== undefined) {
        update(
          (previous) =>
            previous && {
              ...previous,
              square: { ...previous.square, provider: selection },
              clover:
                selection === "clover"
                  ? { ...previous.clover, enabled: true }
                  : previous.clover,
            },
        );
        open(undefined);
        say(t("Pasarela guardada", "Provider saved"));
        return;
      }
      const value = await load(storeId);
      update(value);
      say(t("Consulta actualizada", "Status refreshed"));
    } catch (error) {
      say(
        error instanceof Error &&
          error.message &&
          error.message !== "Failed to fetch"
          ? error.message
          : t(
              "Revisa la conexión y vuelve a consultar antes de repetir el cambio.",
              "Check the connection, settings and pending payments. Refresh before retrying.",
            ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!data)
    return (
      <div role="status">
        {busy ? "Cargando / Loading…" : message}{" "}
        {!busy && (
          <button className={btn} onClick={() => location.reload()}>
            ↻ Reintentar / Retry
          </button>
        )}
      </div>
    );
  const { square: s, clover: c, direct: d } = data;
  const q = s.connection;
  const automatic: Provider =
    c.enabled && c.configured && c.merchantId ? "clover" : "stripe";
  const active = s.provider ?? automatic;
  const pending = t(
    "Guardada · pendiente de verificar",
    "Saved · verification pending",
  );
  const missing = t("No conectada", "Not connected");
  const partial = t("Configuración incompleta", "Incomplete setup");
  const attention = t("Requiere atención", "Needs attention");
  const connected = t("Conectada", "Connected");
  const cards = {
    stripe: {
      name: "Stripe",
      description: t(
        "Cobra con Connect o con tu propia cuenta.",
        "Use Connect or your own account.",
      ),
      id:
        d.mode === "direct"
          ? t("Cuenta propia", "Own account")
          : s.stripeAccount || "Connect",
      env: s.stripeEnvironment,
      ready: s.stripeReady && (d.mode !== "direct" || d.directConfigured),
      status:
        d.mode === "direct"
          ? d.directConfigured
            ? pending
            : partial
          : !s.stripeAccount
            ? missing
            : s.stripeReady
              ? connected
              : attention,
    },
    clover: {
      name: "Clover",
      description: t(
        "Página de pago para pedidos y envíos.",
        "Hosted checkout for orders and shipments.",
      ),
      id: c.merchantId,
      env: c.merchantId ? c.environment : null,
      ready: c.configured && !!c.merchantId,
      status:
        c.configured && c.merchantId
          ? t(
              "Credenciales guardadas · conexión sin verificar",
              "Credentials saved · connection unverified",
            ) +
            " · " +
            (c.enabled
              ? t("Habilitada", "Enabled")
              : t("Deshabilitada", "Disabled"))
          : c.merchantId
            ? partial
            : missing,
    },
    square: {
      name: "Square",
      description: t(
        "Vincula tu comercio y elige una ubicación.",
        "Link your business and select a location.",
      ),
      id: q?.merchantName || q?.merchantId,
      env: q?.environment,
      ready: s.squareReady,
      status: !q
        ? missing
        : q.status !== "connected"
          ? attention
          : !q.locationId
            ? partial
            : !s.squareReady
              ? attention
              : q.lastVerifiedAt
                ? connected
                : pending,
    },
  };
  const ids = Object.keys(cards) as Provider[];
  const env = (v?: string | null) =>
    v === "sandbox"
      ? t("Pruebas", "Test")
      : v === "production"
        ? t("Producción", "Production")
        : "—";
  const current = cards[active];
  const available =
    !s.restricted &&
    (active === "stripe"
      ? s.stripeReady
      : current.ready && (active !== "clover" || c.enabled));
  function activate(provider: Provider | null) {
    const choice = cards[provider ?? automatic];
    if (
      s.restricted ||
      !choice.ready ||
      !confirm(
        [
          name,
          t("Nuevos pedidos", "New orders"),
          choice.name,
          choice.id,
          env(choice.env),
          provider === "clover"
            ? t(
                "También habilita envíos compatibles",
                "Also enables supported shipments",
              )
            : "",
          t("¿Confirmar cambio?", "Confirm change?"),
        ]
          .filter(Boolean)
          .join(" · "),
      )
    )
      return;
    void run(async () => {
      const saved = await request(storeId, "square", {
        action: "provider",
        provider,
      });
      if (saved?.provider !== provider || saved.error)
        throw new Error(
          t("No se confirmó la selección.", "Selection not confirmed."),
        );
    }, provider);
  }
  const props = {
    storeId,
    t,
    run,
    redirect: (url: string) => {
      if (mounted.current) location.assign(url);
    },
  };
  const diag = s.diagnostics;
  return (
    <main
      lang={en ? "en" : "es"}
      className="mx-auto max-w-6xl space-y-6 px-2 py-5 text-slate-900 sm:px-6"
    >
      <div className="flex items-center justify-between">
        <Link
          className="flex items-center gap-2 text-sm font-semibold"
          href="/admin/settings"
        >
          <ArrowLeft size={16} />
          {t("Ajustes", "Settings")}
        </Link>
        <button className={btn} onClick={() => language(!en)}>
          {en ? "Español" : "English"}
        </button>
      </div>
      <header>
        <div className="flex items-center gap-2 text-sm font-bold text-teal-800">
          <Store size={16} />
          {name}
        </div>
        <h1 className="my-2 text-3xl font-bold tracking-tight">
          {t("Plataformas de pago", "Payment platforms")}
        </h1>
        <p className="text-slate-600">
          {t(
            "Conecta y administra las cuentas donde recibirás los pagos de tus clientes.",
            "Connect and manage the accounts that receive your customers’ payments.",
          )}
        </p>
      </header>
      <fieldset disabled={busy} aria-busy={busy} className="min-w-0 space-y-5">
        <section className="flex flex-wrap items-center justify-between gap-5 rounded-3xl bg-[#092342] p-6 text-white">
          <div className="min-w-0 space-y-2">
            <p className="text-xs font-bold uppercase tracking-widest text-sky-200">
              {t("Nuevos pedidos", "New orders")} ·{" "}
              {s.provider
                ? t("Selección manual", "Manual selection")
                : t("Automática", "Automatic")}
            </p>
            <h2 className="text-2xl font-bold">
              {current.name}{" "}
              <span className="break-all text-base font-normal">
                {current.id}
              </span>
            </h2>
            <p className="text-sm">
              {env(current.env)} · {current.status}
            </p>
            <p className={available ? "text-teal-200" : "text-amber-200"}>
              ●{" "}
              {available
                ? t("Pagos en línea habilitados", "Online payments enabled")
                : t(
                    "Pagos en línea no disponibles",
                    "Online payments unavailable",
                  )}
            </p>
          </div>
          <button
            className={btn}
            disabled={s.restricted}
            aria-expanded={panel === "switch"}
            onClick={() => open(panel === "switch" ? undefined : "switch")}
          >
            <ArrowRightLeft size={16} />
            {t("Cambiar pasarela", "Change provider")}
          </button>
        </section>
        {panel === "switch" && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
            <p>
              {t(
                "Solo para nuevos pedidos. Completa la configuración para habilitar cada opción.",
                "New orders only. Complete setup to enable each option.",
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              {[...ids, null].map((id) => (
                <button
                  key={id || "auto"}
                  className={btn}
                  disabled={s.provider === id || !cards[id ?? automatic].ready}
                  onClick={() => activate(id)}
                >
                  {id
                    ? cards[id].name
                    : t("Automática", "Automatic") +
                      " · " +
                      cards[automatic].name}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-3">
          {ids.map((id) => {
            const card = cards[id];
            return (
              <article
                key={id}
                className={
                  "flex min-w-0 flex-col gap-3 rounded-2xl border bg-white p-5 " +
                  (active === id ? "border-teal-600" : "border-slate-200")
                }
              >
                <div className="flex flex-wrap items-center gap-3">
                  <Image
                    alt=""
                    width={34}
                    height={34}
                    unoptimized={id === "clover"}
                    referrerPolicy="no-referrer"
                    src={
                      id === "clover"
                        ? "https://cloverstatic.com/content/icons/web/favicons/android-chrome-192x192.png"
                        : "/payments/" + id + ".png"
                    }
                  />
                  <h2 className="text-xl font-bold">{card.name}</h2>
                  {active === id && (
                    <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
                      {t("Seleccionada", "Selected")}
                    </span>
                  )}
                </div>
                <p className="grow text-sm text-slate-600">
                  {card.description}
                </p>
                <p className="text-sm font-semibold">{card.status}</p>
                <p className="break-all text-sm text-slate-600">
                  {card.id || "—"} · {env(card.env)}
                </p>
                <button
                  className={panel === id ? primary : btn}
                  aria-expanded={panel === id}
                  onClick={() => open(panel === id ? undefined : id)}
                >
                  {panel === id
                    ? t("Cerrar", "Close")
                    : card.status === missing
                      ? t("Conectar", "Connect")
                      : t("Administrar conexión", "Manage connection")}
                  <ChevronRight size={16} />
                </button>
              </article>
            );
          })}
        </div>
        <p
          className="sticky top-2 z-10 break-words rounded-lg bg-white p-2 text-sm font-semibold empty:hidden"
          role="status"
        >
          {busy ? t("Procesando…", "Processing…") : message}
        </p>
        {panel && panel !== "switch" && (
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-relaxed">
            <h2 className="text-xl font-bold">{cards[panel].name}</h2>
            {panel === "clover" ? (
              <CloverPaymentSettings
                {...props}
                data={c}
                activate={() => activate("clover")}
                restricted={s.restricted}
                active={active === "clover" && c.enabled}
              />
            ) : panel === "square" ? (
              <SquarePaymentSettings {...props} data={s} />
            ) : (
              <StripePaymentSettings
                {...props}
                account={s.stripeAccount}
                data={d}
              />
            )}
          </section>
        )}
        <details className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
          <summary className="cursor-pointer text-base font-bold">
            <Activity className="mr-2 inline" size={20} />
            {t("Diagnóstico de pagos", "Payment diagnostics")}
          </summary>
          <div className="mt-4 space-y-3">
            {["Clover", "Square"].map((n, i) => (
              <p key={n}>
                <b>{n}</b> · {t("Sesiones pendientes", "Pending sessions")}{" "}
                {diag.pending[i] ?? "—"} · {t("Por conciliar", "To reconcile")}{" "}
                {diag.review[i] ?? "—"}
              </p>
            ))}
            <p>
              Stripe ·{" "}
              {t(
                "Pedidos pendientes con Stripe asignado",
                "Pending orders explicitly assigned to Stripe",
              )}{" "}
              {diag.stripePending ?? "—"}
            </p>
            <p>
              Clover ·{" "}
              {t(
                "Pagos confirmados en el historial de la tienda",
                "Confirmed payments in store history",
              )}{" "}
              {diag.paidClover ?? "—"}
            </p>
            <p>
              Clover · {t("Fallos en 24 h", "Failures in 24 h")}{" "}
              {diag.failed ?? "—"}
            </p>
            <p>
              Square · {t("Último pago confirmado", "Last confirmed payment")}{" "}
              {diag.lastSquare
                ? new Date(diag.lastSquare).toLocaleString()
                : "—"}
            </p>
            <p>
              {t(
                "Sin evidencia de firma actual. Comprueba la URL en Clover y revisa los eventos en cada plataforma. Compara los pagos pendientes antes de reintentar o devolver dinero.",
                "Current signature unconfirmed. Check the URL in Clover and review events on each platform. Compare pending payments before retrying or refunding.",
              )}
            </p>
            {c.reviews.map((r) => (
              <p key={r.id}>
                Clover · {r.target_id} · USD {(r.total_cents / 100).toFixed(2)}{" "}
                · {r.payment_id}
              </p>
            ))}
            {s.reviews.map((r) => (
              <p key={r.order_id}>
                Square · {r.order_id} · USD {(r.amount_cents / 100).toFixed(2)}{" "}
                · {r.payment_id}
              </p>
            ))}
            <button className={btn} onClick={() => run(async () => {})}>
              {t("Actualizar", "Refresh")}
            </button>
          </div>
        </details>
      </fieldset>
    </main>
  );
}
