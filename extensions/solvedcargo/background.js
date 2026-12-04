// Service worker: lleva el bulto del panel de Perla a la pestaña de SolvedCargo y
// devuelve el HAWB a Perla. Los HAWB quedan en cola (storage.local) hasta que una
// pestaña de Perla con ese folio abierto confirma que el bulto ya lo muestra.
const SOLVED_URLS = ["https://www.solved-anmart.com/cargo/*", "https://solved-anmart.com/cargo/*"];
const SOLVED_HOME = "https://www.solved-anmart.com/cargo/";
const PERLA_URLS = chrome.runtime.getManifest().content_scripts[0].matches;
const PENDING = "pendingHawbs";

async function sendTo(tabId, message) {
  try { await chrome.tabs.sendMessage(tabId, message); return true; } catch { return false; }
}

async function notifyPerla(job, message) {
  if (job?.perlaTabId) await sendTo(job.perlaTabId, { packageId: job.payload.packageId, ...message });
}

async function pending() {
  return (await chrome.storage.local.get(PENDING))[PENDING] || {};
}

async function deliver(tabId, payload) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "fill", payload });
  } catch {
    // La pestaña se abrió antes de instalar la extensión: se inyecta el script sin recargar
    // (recargar SolvedCargo obliga a iniciar sesión otra vez).
    await chrome.scripting.executeScript({ target: { tabId }, files: ["address.js", "solvedcargo.js"] });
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
          message: "Abrí SolvedCargo. Inicia sesión y presiona \"Llenar reserva\" en el panel de Perla de esa pestaña." });
      }
      sendResponse({ ok: true });
      return;
    }
    if (message?.type === "getJob") {
      const { job } = await chrome.storage.session.get("job");
      sendResponse({ payload: job?.payload ?? null });
      return;
    }
    if (message?.type === "hawb") {
      const queue = await pending();
      queue[message.packageId] = { hawb: message.hawb, folio: message.folio ?? null, at: Date.now() };
      await chrome.storage.local.set({ [PENDING]: queue });
      // Aviso inmediato a todas las pestañas de Perla abiertas; la que tenga ese folio lo guarda.
      const tabs = await chrome.tabs.query({ url: PERLA_URLS });
      for (const tab of tabs) await sendTo(tab.id, { type: "hawb", packageId: message.packageId, hawb: message.hawb });
      sendResponse({ ok: true, queued: true });
      return;
    }
    if (message?.type === "getPending") {
      sendResponse({ pending: await pending() });
      return;
    }
    if (message?.type === "ackHawb") {
      const queue = await pending();
      if (queue[message.packageId]?.hawb === message.hawb) {
        delete queue[message.packageId];
        await chrome.storage.local.set({ [PENDING]: queue });
      }
      sendResponse({ ok: true });
      return;
    }
    if (message?.type === "status") {
      const { job } = await chrome.storage.session.get("job");
      if (job && job.payload.packageId === message.packageId) await notifyPerla(job, message);
      sendResponse({ ok: true });
      return;
    }
    sendResponse({ ok: false });
  })();
  return true;
});
