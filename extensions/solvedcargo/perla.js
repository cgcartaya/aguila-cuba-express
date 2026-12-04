// Corre en el panel de Perla. Avisa que la extensión está instalada y hace de
// puente entre la página (window.postMessage) y el service worker.
(() => {
  const APP = "perla-app";
  const EXT = "perla-solvedcargo-ext";
  const version = chrome.runtime.getManifest().version;
  const mark = () => { document.documentElement.dataset.perlaSolvedcargo = version; };
  mark();
  document.addEventListener("DOMContentLoaded", mark);

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.source !== APP || data.type !== "fill" || !data.payload?.packageId) return;
    chrome.runtime.sendMessage({ type: "fill", payload: data.payload }).catch(() => {
      window.postMessage({ source: EXT, type: "status", level: "error", packageId: data.payload.packageId,
        message: "La extensión de SolvedCargo no respondió. Recarga esta página e inténtalo otra vez." }, location.origin);
    });
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || (message.type !== "hawb" && message.type !== "status")) return;
    window.postMessage({ source: EXT, ...message }, location.origin);
  });
})();
