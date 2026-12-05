// Corre en el panel de Perla. Avisa que la extensión está instalada, pasa los bultos
// al service worker y entrega a la página los HAWB que llegan de SolvedCargo.
(() => {
  const APP = "perla-app";
  const EXT = "perla-solvedcargo-ext";
  const version = chrome.runtime.getManifest().version;
  // Si la extensión se actualiza con esta página abierta, este script queda sin conexión:
  // deja de trabajar en silencio (la página nueva carga el script nuevo al recargar).
  const runtimeOk = () => { try { return Boolean(chrome.runtime?.id); } catch { return false; } };
  const mark = () => { document.documentElement.dataset.perlaSolvedcargo = version; };
  mark();
  document.addEventListener("DOMContentLoaded", mark);

  const toPage = (message) => window.postMessage({ source: EXT, ...message }, location.origin);

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.source !== APP || data.type !== "fill" || !data.payload?.packageId) return;
    if (!runtimeOk()) {
      toPage({ type: "status", level: "error", packageId: data.payload.packageId,
        message: "La extensión se actualizó: recarga esta página (Ctrl+F5) y vuelve a presionar SolvedCargo." });
      return;
    }
    chrome.runtime.sendMessage({ type: "fill", payload: data.payload }).catch(() => {
      toPage({ type: "status", level: "error", packageId: data.payload.packageId,
        message: "La extensión de SolvedCargo no respondió. Recarga esta página e inténtalo otra vez." });
    });
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || (message.type !== "hawb" && message.type !== "status")) return;
    toPage(message);
  });

  // HAWB en cola: se entregan a la página hasta que el bulto los muestre ("HAWB 1305…"),
  // y entonces se sacan de la cola. Así no se pierden si el folio no estaba abierto.
  const lastPosted = {};
  let timer = null;
  async function deliverPending() {
    if (!runtimeOk()) { clearInterval(timer); return; }
    // Se lee storage directamente (sin despertar al service worker cada 4 s).
    let queue = {};
    try { queue = (await chrome.storage.local.get("pendingHawbs")).pendingHawbs || {}; } catch { return; }
    if (!Object.keys(queue).length) return;
    const text = document.body?.innerText || "";
    for (const [packageId, item] of Object.entries(queue)) {
      if (text.includes(`HAWB ${item.hawb}`)) {
        try { chrome.runtime.sendMessage({ type: "ackHawb", packageId, hawb: item.hawb }).catch(() => {}); } catch { /* actualizada */ }
        continue;
      }
      if (Date.now() - (lastPosted[packageId] || 0) < 15000) continue;
      lastPosted[packageId] = Date.now();
      toPage({ type: "hawb", packageId, hawb: item.hawb });
    }
  }
  timer = setInterval(deliverPending, 4000);
  window.addEventListener("load", () => setTimeout(deliverPending, 1500));
})();
