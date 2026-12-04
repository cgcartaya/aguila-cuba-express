// Corre en SolvedCargo (solved-anmart.com/cargo). Llena el formulario "Reservas Cubapack"
// con un bulto de Perla y, cuando la operadora presiona Guardar, devuelve el HAWB.
// Nunca presiona Guardar: la operadora revisa y guarda.
(() => {
  if (window.__perlaSolvedCargo) return;
  window.__perlaSolvedCargo = true;

  const hasRuntime = typeof chrome !== "undefined" && chrome.runtime?.id;
  const DEFAULT_GOODS = "CALZADO";
  const sel = (id) => document.getElementById(id);
  const visible = (el) => Boolean(el && el.offsetParent);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const norm = (value) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  // SolvedCargo no acepta & ni comillas.
  const clean = (value) => String(value ?? "").replace(/[&"]/g, " ").replace(/\s+/g, " ").trim();

  const F = {
    form: "id_input_nameconsignee_reservecp_newlist",
    consignee: "id_input_nameconsignee_reservecp_newlist",
    consigneeId: "id_input_cidentity_reservecp_newlist",
    shipper: "id_input_nameshipper_reservecp_newlist",
    shipperPassport: "id_input_spassport_reservecp_newlist",
    quantity: "id_input_quantity_reservecp_newlist",
    weight: "id_input_weight_reservecp_newlist",
    volume: "id_input_volume_reservecp_newlist",
    hawb: "id_input_hbl_reservecp_newlist",
    goods: {
      name: "id_input_namegood_goodscp_newlist",
      quantity: "id_input_quantity_goodscp_newlist",
      labels: "id_input_quantityb_goodscp_newlist",
      weight: "id_input_weight_goodscp_newlist",
      width: "id_input_width_goodscp_newlist",
      length: "id_input_length_goodscp_newlist",
      height: "id_input_height_goodscp_newlist",
      volume: "id_input_volume_goodscp_newlist",
      value: "id_input_value_goodscp_newlist",
      valueBill: "id_input_valuebill_goodscp_newlist",
      piece: "id_input_numberg_goodscp_newlist",
      notes: "id_input_observation_goodscp_newlist",
    },
  };

  async function waitFor(check, timeout = 5000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const value = check();
      if (value) return value;
      await sleep(150);
    }
    return null;
  }

  function fire(el, ...types) {
    for (const type of types) {
      const event = type.startsWith("key")
        ? new KeyboardEvent(type, { bubbles: true, key: "a" })
        : new Event(type, { bubbles: true });
      el.dispatchEvent(event);
    }
  }

  // Escribe en un campo aunque SolvedCargo lo tenga en solo lectura hasta que se enfoca.
  function setField(id, value) {
    const el = sel(id);
    if (!el || value === null || value === undefined || value === "") return false;
    el.focus();
    fire(el, "focus", "click");
    const wasReadOnly = el.readOnly;
    if (wasReadOnly) el.readOnly = false;
    el.value = String(value);
    fire(el, "input", "keyup", "change");
    el.blur();
    fire(el, "blur");
    if (wasReadOnly) el.readOnly = true;
    return true;
  }

  function options(el) {
    const list = el?.list || (el?.getAttribute("list") && sel(el.getAttribute("list")));
    return list ? [...list.options].map((option) => option.value).filter(Boolean) : [];
  }

  // Busca a la persona en la lista de SolvedCargo y la elige (así se llenan cédula,
  // dirección y teléfono, que son de solo lectura).
  async function pickPerson(id, name, checkId, checkValue) {
    const el = sel(id);
    if (!el || !name) return { ok: false, reason: "sin nombre" };
    const target = norm(name);
    el.focus();
    el.value = clean(name);
    fire(el, "input", "keyup");
    const found = await waitFor(() => {
      const list = options(el);
      return list.find((option) => norm(option) === target)
        || list.find((option) => norm(option).startsWith(target))
        || list.find((option) => norm(option).includes(target));
    }, 4000);
    if (!found) return { ok: false, reason: `"${name}" no existe en SolvedCargo` };
    el.value = found;
    fire(el, "input", "change");
    el.blur();
    fire(el, "blur");
    if (checkId && checkValue) {
      const got = await waitFor(() => norm(sel(checkId)?.value), 3000);
      if (got && norm(checkValue) !== got) {
        return { ok: true, warning: `Se eligió "${found}", pero su documento (${sel(checkId).value}) no coincide con ${checkValue}. Revísalo.` };
      }
    }
    return { ok: true };
  }

  function pickGoodsType(preferred) {
    const el = sel(F.goods.name);
    const list = options(el);
    const want = norm(preferred || DEFAULT_GOODS);
    return list.find((option) => norm(option).startsWith(want))
      || list.find((option) => norm(option).includes(want))
      || list[0] || null;
  }

  // Celda de una línea de mercancía ya agregada: se edita con doble clic (así lo hace SolvedCargo).
  async function editGoodsCell(row, field, value) {
    if (value === null || value === undefined || value === "") return true;
    const td = sel(`id_td_${field}_goodscp_newlist_${row}`);
    if (!td) return false;
    td.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const input = await waitFor(() => sel(`id_input_${field}_goodscp_newlist_${row}`), 1500);
    if (!input) return false;
    input.focus();
    input.value = String(value);
    fire(input, "input", "change");
    input.blur();
    fire(input, "blur");
    await sleep(200);
    return true;
  }

  // Filas de mercancía ya agregadas (SolvedCargo también crea una fila vacía extra; esa no cuenta).
  const goodsRows = () => [...document.querySelectorAll("tr[id^='id_tr_goodscp_newlist_']")]
    .map((tr) => Number(tr.id.replace("id_tr_goodscp_newlist_", "")))
    .filter((n) => Number.isFinite(n) && (sel(`id_td_namegood_goodscp_newlist_${n}`)?.innerText || "").trim());

  async function openNewReservation() {
    if (visible(sel(F.form))) return true;
    // Abrir la ventana "Reservas Cubapcak" si está cerrada.
    if (![...document.querySelectorAll("button")].some((b) => visible(b) && /crear nueva reserva/i.test(b.title || ""))) {
      const link = [...document.querySelectorAll("a, div, span")].find((el) => visible(el)
        && /reservas cubapcak/i.test((el.title || el.textContent || "").trim()) && (el.textContent || "").trim().length < 40);
      link?.click();
      await waitFor(() => [...document.querySelectorAll("button")].some((b) => visible(b) && /crear nueva reserva/i.test(b.title || "")), 5000);
    }
    const button = [...document.querySelectorAll("button")].find((b) => visible(b) &&
      /crear nueva reserva/i.test(b.title || b.getAttribute("aria-label") || "") || /^\s*nuevo\s*$/i.test(b.textContent || ""));
    if (!button) return false;
    button.click();
    return Boolean(await waitFor(() => visible(sel(F.form)), 6000));
  }

  async function fill(payload) {
    const notes = [];
    if (!(await openNewReservation())) {
      throw new Error("No encontré el formulario de nueva reserva. Abre \"Reservas Cubapack\" en SolvedCargo y vuelve a presionar Llenar.");
    }
    const r = payload.recipient || {};
    const s = payload.sender || {};

    const consignee = await pickPerson(F.consignee, r.name, F.consigneeId, r.identityCard);
    if (!consignee.ok) notes.push(`Consignatario: ${consignee.reason}. Créalo con ⊕ usando los datos de este panel.`);
    if (consignee.warning) notes.push(consignee.warning);

    const shipper = await pickPerson(F.shipper, s.name, F.shipperPassport, s.passport);
    if (!shipper.ok) notes.push(`Embarcador: ${shipper.reason}. Créalo con ⊕ usando los datos de este panel.`);
    if (shipper.warning) notes.push(shipper.warning);

    // Cantidad, peso y volumen de arriba los calcula SolvedCargo con las líneas de mercancía.
    // Al elegir el tipo de mercancía SolvedCargo agrega la línea con sus valores por defecto
    // (peso 0, 15×16×24); después se corrige celda por celda.
    const before = new Set(goodsRows());
    const goodsType = pickGoodsType();
    if (!goodsType) {
      notes.push("Elige el tipo de mercancía y escribe peso y medidas a mano.");
    } else {
      setField(F.goods.name, goodsType);
      // waitFor necesita un valor "verdadero": la fila 0 se envuelve en un objeto.
      const added = await waitFor(() => { const n = goodsRows().find((i) => !before.has(i)); return n === undefined ? null : { n }; }, 3000);
      const row = added?.n;
      if (row === undefined) {
        notes.push("No se agregó la línea de mercancía: elige el tipo de mercancía a mano.");
      } else {
        const failed = [];
        for (const [field, value, label] of [
          ["weight", payload.weightLb, "peso"], ["width", payload.widthIn, "ancho"], ["length", payload.lengthIn, "largo"],
          ["height", payload.heightIn, "alto"],
          ["observation", clean(`Perla ${payload.code}${payload.contents ? " - " + payload.contents : ""}`).slice(0, 200), "observaciones"],
        ]) {
          if (!(await editGoodsCell(row, field, value))) failed.push(label);
        }
        if (failed.length) notes.push(`Revisa en la línea de mercancía: ${failed.join(", ")}.`);
        if (!payload.weightLb) notes.push("El bulto no tiene peso en Perla: corrige el peso en la línea de mercancía.");
        if (!(payload.lengthIn && payload.widthIn && payload.heightIn)) notes.push("El bulto no tiene medidas en Perla: SolvedCargo dejó 15×16×24, corrígelas.");
      }
    }

    watchSave(payload);
    return notes;
  }

  // Al presionar Guardar se toma el HAWB del formulario y, si la reserva se guardó
  // (el formulario se cierra o el HAWB aparece en la lista), se avisa a Perla.
  let watched = null;
  function watchSave(payload) {
    watched = payload;
    const hawb = sel(F.hawb)?.value?.trim();
    panel.setHawb(hawb);
  }
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.("button");
    if (!watched || !button) return;
    const label = `${button.title || ""}|${(button.textContent || "").trim()}`;
    if (!/^guardar\|/i.test(label) && !/\|guardar$/i.test(label)) return;
    if (!visible(sel(F.form))) return;
    const payload = watched;
    const hawb = sel(F.hawb)?.value?.trim();
    if (!hawb) return;
    setTimeout(async () => {
      const saved = await waitFor(() => !visible(sel(F.form)) || document.body.innerText.includes(hawb), 8000);
      if (saved) report(payload, hawb);
      else panel.status(`No pude confirmar que se guardó. Si la reserva quedó guardada, presiona "Enviar HAWB a Perla".`, true);
    }, 500);
  }, true);

  function report(payload, hawb) {
    watched = null;
    panel.setHawb(hawb, true);
    panel.status(`Reserva guardada. HAWB ${hawb} enviado a Perla.`);
    if (hasRuntime) chrome.runtime.sendMessage({ type: "hawb", packageId: payload.packageId, hawb });
  }

  // ---------- Panel flotante con los datos (para copiar lo que no se llene solo) ----------
  const panel = (() => {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:2147483647;";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      .box{width:340px;max-height:70vh;overflow:auto;font:13px system-ui,sans-serif;background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.25)}
      header{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#061b3a;color:#fff;border-radius:14px 14px 0 0;font-weight:800}
      header button{background:none;border:0;color:#fff;font-size:16px;cursor:pointer}
      .body{padding:10px 12px}
      h4{margin:10px 0 4px;font-size:11px;letter-spacing:.06em;color:#64748b;text-transform:uppercase}
      .row{display:flex;gap:6px;align-items:flex-start;padding:2px 0}
      .row b{min-width:84px;color:#475569;font-weight:600}
      .row span{flex:1;word-break:break-word}
      .row button{border:1px solid #cbd5e1;background:#f8fafc;border-radius:6px;font-size:11px;cursor:pointer;padding:1px 6px}
      .msg{margin-top:8px;padding:8px;border-radius:8px;background:#f0f9ff;color:#075985}
      .msg.err{background:#fef2f2;color:#b91c1c}
      .actions{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
      .actions button{flex:1;padding:7px;border-radius:8px;border:1px solid #059669;background:#059669;color:#fff;font-weight:700;cursor:pointer}
      .actions button.alt{background:#fff;color:#0f172a;border-color:#cbd5e1}
      .hidden{display:none}
    </style>
    <div class="box hidden"><header><span>Perla → SolvedCargo</span><button title="Cerrar">✕</button></header><div class="body"></div></div>`;
    const box = root.querySelector(".box");
    const body = root.querySelector(".body");
    root.querySelector("header button").onclick = () => box.classList.add("hidden");
    let current = null;
    let hawbValue = "";
    let messages = [];

    const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    function row(label, value) {
      if (value === null || value === undefined || value === "") return "";
      return `<div class="row"><b>${esc(label)}</b><span>${esc(value)}</span><button data-copy="${esc(value)}">copiar</button></div>`;
    }
    function render() {
      if (!current) return;
      const p = current, r = p.recipient || {}, s = p.sender || {};
      body.innerHTML = `
        <div><b>Folio #${String(p.folio).padStart(6, "0")}</b> · bulto ${p.pieceNumber} de ${p.pieceCount} · <code>${esc(p.code)}</code></div>
        <h4>Consignatario</h4>${row("Nombre", r.name)}${row("C. Identidad", r.identityCard)}${row("Teléfono", r.phone)}${row("Dirección", r.address)}${row("Municipio", r.municipality)}${row("Provincia", r.province)}
        <h4>Embarcador</h4>${row("Nombre", s.name)}${row("Pasaporte", s.passport)}${row("Teléfono", s.phone)}${row("Dirección", s.address)}
        <h4>Bulto</h4>${row("Peso (lb)", p.weightLb)}${row("Largo (in)", p.lengthIn)}${row("Ancho (in)", p.widthIn)}${row("Alto (in)", p.heightIn)}${row("Contenido", p.contents)}
        <h4>HAWB</h4>${row("HAWB", hawbValue || "— aparece al llenar")}
        ${messages.map((m) => `<div class="msg ${m.err ? "err" : ""}">${esc(m.text)}</div>`).join("")}
        <div class="actions"><button data-act="fill">Llenar reserva</button><button class="alt" data-act="hawb">Enviar HAWB a Perla</button></div>`;
      box.classList.remove("hidden");
    }
    root.addEventListener("click", (event) => {
      const copy = event.target.closest?.("[data-copy]");
      if (copy) { navigator.clipboard.writeText(copy.dataset.copy); copy.textContent = "✓"; return; }
      const act = event.target.closest?.("[data-act]")?.dataset.act;
      if (act === "fill" && current) run(current);
      if (act === "hawb" && current) {
        const value = sel(F.hawb)?.value?.trim() || hawbValue;
        if (value) report(current, value); else api.status("No hay HAWB para enviar.", true);
      }
    });
    const api = {
      show(payload) { current = payload; hawbValue = payload.providerHawb || ""; messages = []; render(); },
      setHawb(value) { if (value) hawbValue = value; render(); },
      status(text, err = false) { messages = [{ text, err }]; render(); },
      notes(list) { messages = list.map((text) => ({ text, err: true })); render(); },
    };
    (document.body || document.documentElement).appendChild(host);
    return api;
  })();

  async function run(payload) {
    panel.show(payload);
    try {
      const notes = await fill(payload);
      if (notes.length) panel.notes(notes);
      else panel.status("Reserva llenada. Revísala y presiona GUARDAR en SolvedCargo.");
      if (hasRuntime) chrome.runtime.sendMessage({ type: "status", level: notes.length ? "error" : "info", packageId: payload.packageId,
        message: notes.length ? `SolvedCargo: ${notes.join(" ")}` : "Reserva llenada en SolvedCargo. Revísala y presiona Guardar allí." });
    } catch (error) {
      panel.status(error.message || String(error), true);
      if (hasRuntime) chrome.runtime.sendMessage({ type: "status", level: "error", packageId: payload.packageId, message: error.message || String(error) });
    }
  }

  if (hasRuntime) {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === "fill" && message.payload) run(message.payload);
    });
    // Pestaña recién abierta: mostrar el bulto pendiente para llenarlo después de iniciar sesión.
    chrome.runtime.sendMessage({ type: "getJob" }).then((response) => {
      if (response?.payload) panel.show(response.payload);
    }).catch(() => {});
  }

  // Para pruebas desde la consola.
  window.__perlaSolvedCargoRun = run;
})();
