// Service worker: lleva el bulto del panel de Perla a la pestaña de SolvedCargo
// y devuelve el HAWB a la pestaña de Perla que lo pidió.
const SOLVED_URLS = ["https://www.solved-anmart.com/cargo/*", "https://solved-anmart.com/cargo/*"];
const SOLVED_HOME = "https://www.solved-anmart.com/cargo/";

async function notifyPerla(job, message) {
  if (!job?.perlaTabId) return;
  try { await chrome.tabs.sendMessage(job.perlaTabId, { packageId: job.payload.packageId, ...message }); } catch { /* pestaña cerrada */ }
}

async function deliver(tabId, payload) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "fill", payload });
  } catch {
    // La pestaña se abrió antes de instalar la extensión: se inyecta el script sin recargar
    // (recargar SolvedCargo obliga a iniciar sesión otra vez).
    await chrome.scripting.executeScript({ target: { tabId }, files: ["solvedcargo.js"] });
    await chrome.tabs.sendMessage(tabId, { type: "fill", payload });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message?.type === "fill" && sender.tab) {
      const job = { payload: message.payload, perlaTabId: sender.tab.id };
      await chrome.storage.session.set({ job });
      const [tab] = await chrome.tabs.query({ url: SOLVED_URLS });
      if (tab) {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        try {
          await deliver(tab.id, job.payload);
        } catch (error) {
          await notifyPerla(job, { type: "status", level: "error", message: "No se pudo llenar SolvedCargo: " + (error?.message || error) });
        }
      } else {
        await chrome.tabs.create({ url: SOLVED_HOME });
        await notifyPerla(job, { type: "status", level: "info",
          message: "Abrí SolvedCargo en una pestaña nueva. Inicia sesión y presiona \"Llenar reserva\" en el panel de Perla que aparece allí." });
      }
      sendResponse({ ok: true });
      return;
    }
    if (message?.type === "getJob") {
      const { job } = await chrome.storage.session.get("job");
      sendResponse({ payload: job?.payload ?? null });
      return;
    }
    if (message?.type === "hawb" || message?.type === "status") {
      const { job } = await chrome.storage.session.get("job");
      if (job && job.payload.packageId === message.packageId) await notifyPerla(job, message);
      sendResponse({ ok: true });
      return;
    }
    sendResponse({ ok: false });
  })();
  return true;
});
