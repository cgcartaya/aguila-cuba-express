// Corre en SolvedCargo (solved-anmart.com/cargo). Llena el formulario "Reservas Cubapack"
// con un bulto de Perla y, cuando la operadora presiona Guardar, devuelve el HAWB.
// Nunca presiona Guardar (ni en la reserva ni en las fichas de persona): la operadora revisa y guarda.
(() => {
  // Al actualizar la extensión, el script viejo se queda en la pestaña sin conexión
  // ("Extension context invalidated"). La versión nueva lo retira y toma el control sin recargar
  // SolvedCargo (recargar obliga a iniciar sesión otra vez).
  const runtimeOk = () => { try { return Boolean(chrome.runtime?.id); } catch { return false; } };
  const previous = window.__perlaSolvedCargo;
  if (previous && typeof previous.alive === "function" && previous.alive()) return;
  if (previous && typeof previous.retire === "function") previous.retire();
  let retired = false;
  let panelHost = null;
  const instance = { alive: () => !retired && runtimeOk(), retire: () => { retired = true; panelHost?.remove(); } };
  window.__perlaSolvedCargo = instance;
  // Panel de versiones anteriores (sin forma de retirarse): se quita para que no quede duplicado.
  if (previous === true) {
    document.querySelectorAll("body > div").forEach((el) => {
      if (el.shadowRoot?.querySelector(".box") && el.style.zIndex === "2147483647") el.remove();
    });
  }

  const hasRuntime = typeof chrome !== "undefined" && runtimeOk();
  // Envía al service worker sin romper si la extensión se actualizó mientras tanto.
  function send(message) {
    if (!hasRuntime || retired) return Promise.resolve(null);
    if (!runtimeOk()) { instance.retire(); return Promise.resolve(null); }
    try { return chrome.runtime.sendMessage(message).catch(() => null); } catch { instance.retire(); return Promise.resolve(null); }
  }
  const DEFAULT_GOODS = "CALZADO";
  const PERSON_WAIT_MS = 15 * 60 * 1000;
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
    hawb: "id_input_hbl_reservecp_newlist",
    classification: "id_input_idclasification_reservecp_newlist",
    manifest: "id_input_idnumbercp_reservecp_newlist",
    guide: "id_input_idguidecp_reservecp_newlist",
    goodsName: "id_input_namegood_goodscp_newlist",
  };
  const NEW_CONSIGNEE = (field) => `id_input_${field}_consignee_new`;
  const createdNames = new Set();
  const NEW_SHIPPER = (field) => `id_input_${field}_shipper_new`;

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

  function bestOption(list, wanted) {
    const target = norm(wanted);
    if (!target) return null;
    return list.find((option) => norm(option) === target)
      || list.find((option) => norm(option).startsWith(target))
      || list.find((option) => norm(option).includes(target))
      || list.find((option) => target.includes(norm(option)) && norm(option).length > 3)
      || null;
  }

  function mark(el, missing) {
    if (!el) return;
    el.style.outline = missing ? "2px solid #dc2626" : "";
    el.style.background = missing ? "#fef2f2" : "";
  }

  // Busca a la persona en la lista de SolvedCargo y la elige (así se llenan cédula,
  // dirección y teléfono, que son de solo lectura). Si no está, deja el campo vacío.
  async function pickPerson(id, name, checkId, checkValue) {
    const el = sel(id);
    if (!el || !name) return { ok: false, reason: "sin nombre en Perla" };
    el.focus();
    el.value = clean(name);
    fire(el, "input", "keyup");
    const found = await waitFor(() => bestOption(options(el), name), 2500);
    if (!found) {
      el.value = "";
      fire(el, "input");
      mark(el, true);
      return { ok: false, missing: true };
    }
    el.value = found;
    fire(el, "input", "change");
    el.blur();
    fire(el, "blur");
    mark(el, false);
    if (checkId && checkValue) {
      const got = await waitFor(() => norm(sel(checkId)?.value), 3000);
      if (got && norm(checkValue) !== got) {
        return { ok: true, warning: `Se eligió "${found}" pero su documento no coincide con ${checkValue}. Revísalo.` };
      }
    }
    return { ok: true };
  }

  // "MARIA DE LOS ANGELES AMADOR GARCIA" → nombres "MARIA" / "DE LOS ANGELES",
  // apellidos "AMADOR" / "GARCIA". Las partículas (DE, LA, DEL…) se pegan al apellido.
  const PARTICLES = new Set(["DE", "DEL", "LA", "LAS", "LOS", "Y", "SAN", "SANTA"]);
  function splitName(full) {
    const tokens = clean(full).toUpperCase().split(" ").filter(Boolean);
    const takeSurname = () => {
      if (!tokens.length) return "";
      const parts = [tokens.pop()];
      while (tokens.length > 1 && PARTICLES.has(tokens[tokens.length - 1])) parts.unshift(tokens.pop());
      return parts.join(" ");
    };
    if (tokens.length <= 1) return { first: tokens[0] || "", second: "", surname: "", second_surname: "" };
    if (tokens.length === 2) return { first: tokens[0], second: "", surname: tokens[1], second_surname: "" };
    const secondSurname = takeSurname();
    const surname = tokens.length > 1 ? takeSurname() : "";
    const [first = "", ...rest] = tokens;
    return surname
      ? { first, second: rest.join(" "), surname, second_surname: secondSurname }
      : { first, second: "", surname: secondSurname, second_surname: "" };
  }

  function clickAdd(id) {
    const button = sel(`${id}_btn_add`);
    if (!button) return false;
    button.click();
    return true;
  }

  // Abre ⊕ de consignatario y llena la ficha. El primer nombre va primero: SolvedCargo
  // avisa "El primer nombre no puede estar vacío" si se sale de ese campo vacío.
  async function openNewConsignee(person) {
    if (!clickAdd(F.consignee)) return false;
    if (!(await waitFor(() => visible(sel(NEW_CONSIGNEE("firstname"))), 4000))) return false;
    // Si Perla tiene el nombre y la dirección por partes se usan tal cual; si no, se separa el nombre
    // (las dos últimas palabras son los apellidos) y la dirección completa va en "Calle".
    const parts = person.nameParts && person.nameParts.first ? person.nameParts : null;
    const guessed = splitName(person.name);
    const name = parts
      ? { first: parts.first, second: parts.middle || "", surname: parts.last || "", second_surname: parts.second_last || "" }
      : guessed;
    setField(NEW_CONSIGNEE("firstname"), clean(name.first).toUpperCase());
    setField(NEW_CONSIGNEE("secondname"), clean(name.second).toUpperCase());
    setField(NEW_CONSIGNEE("surname"), clean(name.surname).toUpperCase());
    setField(NEW_CONSIGNEE("sndsurname"), clean(name.second_surname).toUpperCase());
    setField(NEW_CONSIGNEE("identity"), person.identityCard);
    setField(NEW_CONSIGNEE("telephone"), person.phone);
    // Dirección por partes: la de Perla si existe; si no, se separa la dirección de una línea.
    // A cada valor se le quita la palabra de su etiqueta (nada de "ENTRE 4" en "Entre calle").
    const { parseCubanAddress, cleanPart } = window.__perlaAddress;
    const stored = person.addressParts && person.addressParts.street ? person.addressParts : null;
    const address = stored || parseCubanAddress(person.address, { province: person.province, municipality: person.municipality });
    if (address.street) {
      setField(NEW_CONSIGNEE("street"), cleanPart("street", address.street));
      setField(NEW_CONSIGNEE("building"), cleanPart("number", address.number, !stored));
      setField(NEW_CONSIGNEE("between1"), cleanPart("between", address.between));
      setField(NEW_CONSIGNEE("between2"), cleanPart("and", address.and));
      setField(NEW_CONSIGNEE("apartment"), [cleanPart("apartment", address.apartment, !stored),
        cleanPart("neighborhood", address.neighborhood, !stored)].filter(Boolean).join(", "));
      setField(NEW_CONSIGNEE("floor"), cleanPart("floor", address.floor, !stored));
    } else {
      setField(NEW_CONSIGNEE("street"), clean(person.address).slice(0, 150));
    }
    const province = bestOption(options(sel(NEW_CONSIGNEE("idprovince"))), person.province);
    if (province) {
      setField(NEW_CONSIGNEE("idprovince"), province);
      // Al elegir la provincia, SolvedCargo reduce la lista de municipios.
      await sleep(600);
      const municipality = bestOption(options(sel(NEW_CONSIGNEE("idmunicipality"))), person.municipality);
      if (municipality) setField(NEW_CONSIGNEE("idmunicipality"), municipality);
    }
    sel(NEW_CONSIGNEE("firstname"))?.focus();
    return true;
  }

  // SolvedCargo exige la nacionalidad del embarcador y Perla no la guarda: se deduce del
  // documento. 11 dígitos que empiezan por una fecha (AAMMDD) = carnet cubano → CUB;
  // 9 dígitos = pasaporte de EE. UU. → US; si no se sabe, CUB (la mayoría) y se avisa.
  function guessNationality(documentNumber) {
    const doc = String(documentNumber ?? "").replace(/\s+/g, "").toUpperCase();
    const month = Number(doc.slice(2, 4)), day = Number(doc.slice(4, 6));
    if (/^\d{11}$/.test(doc) && month >= 1 && month <= 12 && day >= 1 && day <= 31) return { code: "CUB", sure: true };
    if (/^\d{9}$/.test(doc)) return { code: "US", sure: true };
    return { code: "CUB", sure: false };
  }

  function setSelect(id, value) {
    const el = sel(id);
    if (!el || ![...el.options].some((option) => option.value === value)) return false;
    el.value = value;
    fire(el, "input", "change");
    return true;
  }

  let lastShipperNationalityGuess = null;
  async function openNewShipper(person) {
    if (!clickAdd(F.shipper)) return false;
    if (!(await waitFor(() => visible(sel(NEW_SHIPPER("name"))), 4000))) return false;
    setField(NEW_SHIPPER("name"), clean(person.name).toUpperCase());
    setField(NEW_SHIPPER("passport"), person.passport);
    setField(NEW_SHIPPER("phone"), person.phone);
    setField(NEW_SHIPPER("address"), clean(person.address).slice(0, 150));
    setField(NEW_SHIPPER("email"), person.email);
    if (person.birthDate) setField(NEW_SHIPPER("birthday"), String(person.birthDate).slice(0, 10));
    lastShipperNationalityGuess = guessNationality(person.passport);
    setSelect(NEW_SHIPPER("nacionality"), lastShipperNationalityGuess.code);
    sel(NEW_SHIPPER("name"))?.focus();
    return true;
  }

  // Elige a la persona; si no existe, abre su ficha nueva llena, espera a que la
  // operadora la guarde y la vuelve a buscar.
  async function ensurePerson(kind, person) {
    const isConsignee = kind === "consignee";
    const label = isConsignee ? "consignatario" : "embarcador";
    const fieldId = isConsignee ? F.consignee : F.shipper;
    const pick = () => isConsignee
      ? pickPerson(F.consignee, person.name, F.consigneeId, person.identityCard)
      : pickPerson(F.shipper, person.name, F.shipperPassport, person.passport);

    const first = await pick();
    if (first.ok || !first.missing) return first.ok ? first : { ok: false, note: `Falta el ${label}: ${first.reason}.` };
    // Ya se creó en esta sesión pero la lista de SolvedCargo no lo trae: no se crea otra vez.
    if (createdNames.has(norm(person.name))) {
      return { ok: false, note: `El ${label} ${person.name} ya se creó, pero no aparece en la lista de SolvedCargo. Recarga SolvedCargo (F5) o búscalo con △.` };
    }

    const opened = isConsignee ? await openNewConsignee(person) : await openNewShipper(person);
    if (!opened) return { ok: false, note: `Falta crear el ${label} con ⊕ (datos en el panel).` };
    const nationalityHint = !isConsignee && lastShipperNationalityGuess && !lastShipperNationalityGuess.sure
      ? ` Confirma la nacionalidad (puse ${lastShipperNationalityGuess.code}).` : "";
    panel.status(isConsignee
      ? "Consignatario nuevo: revisa su ficha (nombres, apellidos, provincia y municipio) y presiona GUARDAR en esa ventana."
      : `Embarcador nuevo: revisa su ficha (nombre, pasaporte, nacionalidad) y presiona GUARDAR en esa ventana.${nationalityHint}`, "warn");
    const formField = isConsignee ? NEW_CONSIGNEE("firstname") : NEW_SHIPPER("name");
    const closed = await waitFor(() => !visible(sel(formField)), PERSON_WAIT_MS);
    if (!closed) return { ok: false, note: `No se guardó el ${label} nuevo.` };
    await sleep(800);
    createdNames.add(norm(person.name));

    // Al guardar, SolvedCargo suele ponerlo en la reserva; si no, se busca otra vez.
    const checkId = isConsignee ? F.consigneeId : F.shipperPassport;
    if (sel(fieldId)?.value && sel(checkId)?.value) { mark(sel(fieldId), false); return { ok: true }; }
    const again = await pick();
    return again.ok ? again : { ok: false, note: `El ${label} no quedó elegido: búscalo en la lista.` };
  }

  // ---------- Tipo de mercancía ----------
  // SolvedCargo tiene su catálogo (bilingüe: "ESPAÑOL / ENGLISH"). Se elige el tipo que
  // corresponde al Contenido del bulto en Perla; si no hay una coincidencia clara se le
  // pregunta a la operadora en el panel, y lo que elija se recuerda para ese contenido.
  const STOP = new Set(["DE", "DEL", "LA", "LAS", "LOS", "EL", "Y", "CON", "PARA", "POR", "UN", "UNA", "UNOS", "UNAS",
    "SIN", "EN", "AL", "O", "THE", "AND", "OF", "WITH", "FOR", "NEW", "NUEVO", "NUEVA", "NUEVOS", "USADO", "USADA",
    "CAJA", "CAJAS", "BULTO", "PAQUETE", "NEVER", "USED", "OPERATED", "OPERADA", "OPERADO"]);
  const stem = (word) => word.length > 5 ? word.slice(0, 5) : word.replace(/S$/, "");
  const words = (text) => [...new Set(norm(text).split(" ")
    .filter((word) => word.length >= 3 && !STOP.has(word) && !/^\d+$/.test(word)).map(stem))];

  function rankGoods(catalog, contents) {
    const wanted = words(contents);
    if (!wanted.length) return [];
    return catalog.map((option) => {
      const have = new Set(words(option));
      const hits = wanted.filter((word) => have.has(word)).length;
      return { option, hits, score: hits / wanted.length + (hits / Math.max(have.size, 1)) * 0.3 };
    }).filter((item) => item.hits > 0).sort((a, b) => b.score - a.score);
  }

  const GENERAL_WORDS = new Set(["ROPA", "ZAPAT", "TENIS", "CALZA", "ASEO", "COMID", "ALIME", "CONFE", "MISCE", "VARIO",
    "VARIA", "PERFU", "JABON", "CHAMP", "DETER", "BISUT", "PREND", "JUGUE", "ZAPAT", "CHANC", "PERSO", "HIGIE", "MEDIC",
    "VITAM", "GOLOS", "CARAM", "CAFE", "LECHE", "ACEIT", "ARROZ", "FRIJO", "PASTA"].map(stem));

  const GOODS_KEY = "perlaSolvedCargoGoods";
  async function learnedGoods() {
    try {
      if (hasRuntime && runtimeOk()) return (await chrome.storage.local.get(GOODS_KEY))[GOODS_KEY] || {};
      return JSON.parse(localStorage.getItem(GOODS_KEY) || "{}");
    } catch { return {}; }
  }
  async function rememberGoods(contents, option) {
    const key = norm(contents);
    if (!key) return;
    const map = await learnedGoods();
    map[key] = option;
    try {
      if (hasRuntime && runtimeOk()) await chrome.storage.local.set({ [GOODS_KEY]: map });
      else localStorage.setItem(GOODS_KEY, JSON.stringify(map));
    } catch { /* sin almacenamiento */ }
  }

  async function chooseGoodsType(payload) {
    const catalog = options(sel(F.goodsName));
    if (!catalog.length) return null;
    const contents = String(payload.contents ?? "").trim();
    if (contents) {
      const learned = (await learnedGoods())[norm(contents)];
      if (learned && catalog.includes(learned)) return { option: learned, how: "recordado" };
    }
    // Ropa, calzado, aseo, comida, etc. van en el tipo general (CALZADO, CONFECCIONES, ALIMENTOS…).
    const general = bestOption(catalog, DEFAULT_GOODS);
    const wantedWords = words(contents);
    if (general && wantedWords.length && wantedWords.every((word) => GENERAL_WORDS.has(word))) return { option: general, how: "general" };
    const ranked = rankGoods(catalog, contents);
    const [top, next] = ranked;
    const needed = Math.min(2, words(contents).length);
    if (top && top.hits >= needed && (!next || top.score > next.score + 0.15)) return { option: top.option, how: "por el contenido" };
    const option = await panel.chooseGoods({
      contents, catalog,
      suggestions: ranked.slice(0, 8).map((item) => item.option),
      general,
    });
    return option ? { option, how: "elegido" } : null;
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

  const newReservationButton = () => [...document.querySelectorAll("button")]
    .find((b) => visible(b) && /crear nueva reserva/i.test(b.title || b.getAttribute("aria-label") || ""));

  async function openNewReservation() {
    if (visible(sel(F.form))) return true;
    if (!newReservationButton()) {
      // Abrir la ventana "Reservas Cubapcak" si está cerrada.
      const link = [...document.querySelectorAll("a, div, span")].find((el) => visible(el)
        && /reservas cubapcak/i.test((el.title || el.textContent || "").trim()) && (el.textContent || "").trim().length < 40);
      link?.click();
      await waitFor(newReservationButton, 5000);
    }
    const button = newReservationButton();
    if (!button) return false;
    button.click();
    return Boolean(await waitFor(() => visible(sel(F.form)), 6000));
  }

  async function fillGoods(payload, notes) {
    const before = new Set(goodsRows());
    const choice = await chooseGoodsType(payload);
    if (!choice) { notes.push("Elige el tipo de mercancía en SolvedCargo y escribe peso y medidas."); return; }
    goodsChosen = choice.option;
    // Al elegir el tipo, SolvedCargo agrega la línea con sus valores por defecto (peso 0, 15×16×24).
    setField(F.goodsName, choice.option);
    if (payload.contents) rememberGoods(payload.contents, choice.option);
    // waitFor necesita un valor "verdadero": la fila 0 se envuelve en un objeto.
    const added = await waitFor(() => { const n = goodsRows().find((i) => !before.has(i)); return n === undefined ? null : { n }; }, 3000);
    if (!added) { notes.push("No se agregó la línea de mercancía: elige el tipo a mano."); return; }
    const failed = [];
    for (const [field, value, label] of [
      ["weight", payload.weightLb, "peso"], ["width", payload.widthIn, "ancho"], ["length", payload.lengthIn, "largo"],
      ["height", payload.heightIn, "alto"],
      ["observation", clean(`Perla ${payload.code}${payload.contents ? " - " + payload.contents : ""}`).slice(0, 200), "observaciones"],
    ]) {
      if (!(await editGoodsCell(added.n, field, value))) failed.push(label);
    }
    if (failed.length) notes.push(`Revisa en la mercancía: ${failed.join(", ")}.`);
    if (!payload.weightLb) notes.push("Falta el peso del bulto.");
    if (!(payload.lengthIn && payload.widthIn && payload.heightIn)) notes.push("Faltan las medidas: quedaron 15×16×24.");
  }

  // Manifiesto y guía de la última reserva guardada (se proponen; la operadora confirma).
  const LAST_KEY = "perlaSolvedCargoLast";
  async function loadLast() {
    try {
      if (hasRuntime && runtimeOk()) return (await chrome.storage.local.get(LAST_KEY))[LAST_KEY] || {};
      return JSON.parse(localStorage.getItem(LAST_KEY) || "{}");
    } catch { return {}; }
  }
  function saveLast() {
    const value = { manifest: sel(F.manifest)?.value || "", guide: sel(F.guide)?.value || "" };
    if (!value.manifest && !value.guide) return;
    try {
      if (hasRuntime && runtimeOk()) chrome.storage.local.set({ [LAST_KEY]: value }).catch(() => {});
      else localStorage.setItem(LAST_KEY, JSON.stringify(value));
    } catch { /* sin almacenamiento */ }
  }

  // Manifiesto: el de la última reserva guardada en este navegador; si no hay, el que
  // nombra al proveedor del envío ("Fergo Cargo" → ANMART 06 FERGO). Guía: la última
  // guardada o, si no hay, la más reciente de la lista (SolvedCargo propone la más vieja).
  async function fillHeader(payload) {
    const classification = bestOption(options(sel(F.classification)), "ENVIO");
    if (classification) setField(F.classification, classification);
    const last = await loadLast();
    const manifests = options(sel(F.manifest));
    const guides = options(sel(F.guide));
    let manifest = last.manifest && manifests.find((option) => option === last.manifest);
    if (!manifest) {
      const provider = words(payload.provider || "");
      manifest = manifests.find((option) => { const have = new Set(words(option)); return provider.some((word) => have.has(word)); })
        || (manifests.length === 1 ? manifests[0] : null);
    }
    const guide = (last.guide && guides.find((option) => option === last.guide)) || guides[guides.length - 1] || null;
    if (manifest) setField(F.manifest, manifest);
    if (guide) setField(F.guide, guide);
    const guideName = guide ? guide.split("/")[0].trim() : "";
    if (manifest && guide) return `Confirma manifiesto (${manifest}) y guía (${guideName}).`;
    if (guide) return `Elige el manifiesto. Puse la guía ${guideName}: confírmala.`;
    return "Elige el manifiesto y la guía o buque.";
  }

  async function fill(payload) {
    const notes = [];
    goodsChosen = "";
    if (visible(sel(F.form)) && goodsRows().length) {
      throw new Error("Hay una reserva abierta que ya tiene mercancía. Guárdala, o ciérrala con la X, y presiona \"Llenar reserva\" otra vez.");
    }
    if (!(await openNewReservation())) {
      throw new Error("No encontré el formulario de nueva reserva. Abre \"Reservas Cubapack\" y presiona Llenar otra vez.");
    }
    const consignee = await ensurePerson("consignee", payload.recipient || {});
    if (consignee.note) notes.push(consignee.note);
    if (consignee.warning) notes.push(consignee.warning);

    const shipper = await ensurePerson("shipper", payload.sender || {});
    if (shipper.note) notes.push(shipper.note);
    if (shipper.warning) notes.push(shipper.warning);

    await fillGoods(payload, notes);
    reminder = await fillHeader(payload);
    watchSave(payload);
    return notes;
  }

  // Al presionar Guardar se toma el HAWB del formulario y, si la reserva se guardó
  // (el formulario se cierra o el HAWB aparece en la lista), se avisa a Perla.
  let watched = null;
  let reminder = "";
  let goodsChosen = "";
  function watchSave(payload) {
    watched = payload;
    panel.setHawb(sel(F.hawb)?.value?.trim());
  }
  document.addEventListener("click", (event) => {
    if (retired) return;
    const button = event.target.closest?.("button");
    if (!watched || !button || button.id !== "id_btn_save_reservecp_new") return;
    if (!visible(sel(F.form))) return;
    const payload = watched;
    const hawb = sel(F.hawb)?.value?.trim();
    if (!hawb) return;
    saveLast();
    setTimeout(async () => {
      const saved = await waitFor(() => !visible(sel(F.form)) || document.body.innerText.includes(hawb), 8000);
      if (saved) report(payload, hawb);
      else panel.status("No pude confirmar que se guardó. Si quedó guardada, presiona \"Enviar HAWB a Perla\".", "error");
    }, 500);
  }, true);

  function report(payload, hawb) {
    watched = null;
    panel.setHawb(hawb);
    const folio = `#${String(payload.folio).padStart(6, "0")}`;
    panel.status(`HAWB ${hawb} enviado a Perla. Queda en el bulto en cuanto el folio ${folio} esté abierto en Perla.`, "ok");
    send({ type: "hawb", packageId: payload.packageId, hawb, folio: payload.folio });
  }

  // ---------- Panel flotante: plegado muestra solo el estado; desplegado, los datos para copiar ----------
  const panel = (() => {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:2147483647;";
    host.dataset.perlaSolvedcargoPanel = "1";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      .box{width:320px;font:13px system-ui,sans-serif;background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25)}
      header{display:flex;gap:6px;justify-content:space-between;align-items:center;padding:8px 10px;background:#061b3a;color:#fff;border-radius:12px 12px 0 0;font-weight:800;font-size:12px}
      header button{background:none;border:0;color:#fff;font-size:14px;cursor:pointer;padding:0 4px}
      .body{padding:8px 10px}
      .details{max-height:38vh;overflow:auto;border-top:1px solid #e2e8f0;margin-top:8px;padding-top:4px}
      h4{margin:8px 0 2px;font-size:10px;letter-spacing:.06em;color:#64748b;text-transform:uppercase}
      .row{display:flex;gap:6px;align-items:flex-start;padding:1px 0;font-size:12px}
      .row b{min-width:76px;color:#475569;font-weight:600}
      .row span{flex:1;word-break:break-word}
      .row button{border:1px solid #cbd5e1;background:#f8fafc;border-radius:6px;font-size:10px;cursor:pointer;padding:0 5px}
      .msg{margin-top:6px;padding:6px 8px;border-radius:8px;background:#f0f9ff;color:#075985;font-size:12px}
      .msg.error{background:#fef2f2;color:#b91c1c}.msg.warn{background:#fffbeb;color:#92400e}.msg.ok{background:#ecfdf5;color:#065f46}
      .actions{display:flex;gap:6px;margin-top:8px}
      .actions button{flex:1;padding:6px;border-radius:8px;border:1px solid #059669;background:#059669;color:#fff;font-weight:700;cursor:pointer;font-size:12px}
      .actions button.alt{background:#fff;color:#0f172a;border-color:#cbd5e1}
      .toggle{margin-top:6px;background:none;border:0;color:#0369a1;cursor:pointer;font-size:12px;padding:0}
      .search{width:100%;box-sizing:border-box;margin-top:6px;padding:6px 8px;border:1px solid #94a3b8;border-radius:8px;font-size:12px}
      .list{max-height:30vh;overflow:auto;margin-top:6px;display:flex;flex-direction:column;gap:4px}
      .list button{text-align:left;border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;padding:5px 7px;font-size:11px;cursor:pointer;color:#0f172a}
      .list button:hover{background:#ecfeff;border-color:#0891b2}
      .list em{color:#64748b;font-style:normal}
      .hidden{display:none}
    </style>
    <div class="box hidden"><header><span class="title">Perla → SolvedCargo</span><span><button data-act="min" title="Minimizar">–</button><button data-act="close" title="Cerrar">✕</button></span></header><div class="body"></div></div>`;
    const box = root.querySelector(".box");
    const body = root.querySelector(".body");
    let current = null;
    let hawbValue = "";
    let messages = [];
    let expanded = false;
    let minimized = false;
    let chooser = null;

    const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    function row(label, value) {
      if (value === null || value === undefined || value === "") return "";
      return `<div class="row"><b>${esc(label)}</b><span>${esc(value)}</span><button data-copy="${esc(value)}">copiar</button></div>`;
    }
    function chooserHtml() {
      if (!chooser) return "";
      return `<div class="msg warn">Elige el tipo de mercancía para: <b>${esc(chooser.contents || "(el bulto no tiene Contenido en Perla)")}</b></div>
        <input class="search" placeholder="Buscar en el catálogo: bicicleta, ecoflow, colchón…" value="${esc(chooser.query)}">
        <div class="list"></div>
        <div class="actions">${chooser.general ? '<button class="alt" data-act="goods-general">Usar general (calzado, ropa…)</button>' : ""}
          <button class="alt" data-act="goods-skip">Lo elijo yo</button></div>`;
    }
    function updateList() {
      const list = root.querySelector(".list");
      if (!chooser || !list) return;
      const query = words(chooser.query);
      chooser.items = query.length
        ? chooser.catalog.filter((option) => { const have = new Set(words(option)); return query.every((word) => have.has(word)); })
        : (chooser.suggestions.length ? chooser.suggestions : chooser.catalog);
      list.innerHTML = chooser.items.slice(0, 40).map((option, index) => {
        const [es, ...en] = option.split(" / ");
        return `<button data-goods="${index}"><b>${esc(es.slice(0, 120))}</b>${en.length ? `<br><em>${esc(en.join(" / ").slice(0, 120))}</em>` : ""}</button>`;
      }).join("") || '<em>No hay coincidencias. Prueba otra palabra.</em>';
    }

    function render() {
      if (!current) return;
      const p = current, r = p.recipient || {}, s = p.sender || {};
      root.querySelector(".title").textContent = `Perla · Folio #${String(p.folio).padStart(6, "0")} · bulto ${p.pieceNumber}/${p.pieceCount}`;
      body.classList.toggle("hidden", minimized);
      body.innerHTML = `
        <div class="row"><b>Para</b><span>${esc(r.name || "—")}</span></div>
        <div class="row"><b>HAWB</b><span>${esc(hawbValue || "aparece al llenar")}</span></div>
        ${chooser ? chooserHtml() : messages.map((m) => `<div class="msg ${m.level}">${esc(m.text)}</div>`).join("")}
        <div class="actions ${chooser ? "hidden" : ""}"><button data-act="fill">Llenar reserva</button><button class="alt" data-act="hawb">Enviar HAWB a Perla</button></div>
        <button class="toggle" data-act="toggle">${expanded ? "Ocultar datos ▴" : "Ver todos los datos ▾"}</button>
        <div class="details ${expanded ? "" : "hidden"}">
          <h4>Consignatario</h4>${row("Nombre", r.name)}${row("C. Identidad", r.identityCard)}${row("Teléfono", r.phone)}${row("Dirección", r.address)}${row("Municipio", r.municipality)}${row("Provincia", r.province)}
          <h4>Embarcador</h4>${row("Nombre", s.name)}${row("Pasaporte", s.passport)}${row("Teléfono", s.phone)}${row("Dirección", s.address)}${row("Email", s.email)}${row("Nacimiento", s.birthDate)}
          <h4>Bulto ${esc(p.code)}</h4>${row("Peso (lb)", p.weightLb)}${row("Largo (in)", p.lengthIn)}${row("Ancho (in)", p.widthIn)}${row("Alto (in)", p.heightIn)}${row("Contenido", p.contents)}
        </div>`;
      box.classList.remove("hidden");
      updateList();
    }
    root.addEventListener("input", (event) => {
      if (!chooser || !event.target.classList?.contains("search")) return;
      chooser.query = event.target.value;
      updateList();
    });
    root.addEventListener("click", (event) => {
      const goods = event.target.closest?.("[data-goods]");
      if (goods && chooser) { chooser.finish(chooser.items[Number(goods.dataset.goods)] || null); return; }
      const copy = event.target.closest?.("[data-copy]");
      if (copy) { navigator.clipboard.writeText(copy.dataset.copy); copy.textContent = "✓"; return; }
      const act = event.target.closest?.("[data-act]")?.dataset.act;
      if (act === "close") box.classList.add("hidden");
      if (act === "min") { minimized = !minimized; render(); }
      if (act === "toggle") { expanded = !expanded; render(); }
      if (act === "goods-general" && chooser) chooser.finish(chooser.general);
      if (act === "goods-skip" && chooser) chooser.finish(null);
      if (act === "fill" && current) run(current);
      if (act === "hawb" && current) {
        const value = sel(F.hawb)?.value?.trim() || hawbValue;
        if (!value) { api.status("No hay HAWB para enviar.", "error"); return; }
        if (visible(sel(F.form)) && !window.confirm("La reserva todavía está abierta en SolvedCargo. Envía el HAWB a Perla solo si ya la guardaste. ¿Enviarlo?")) return;
        report(current, value);
      }
    });
    const api = {
      show(payload) { current = payload; hawbValue = payload.providerHawb || ""; messages = []; minimized = false; render(); },
      setHawb(value) { if (value) hawbValue = value; render(); },
      status(text, level = "info") { messages = [{ text, level }]; render(); },
      notes(list) { messages = list.map((text) => ({ text, level: "error" })); render(); },
      chooseGoods({ contents, catalog, suggestions, general }) {
        return new Promise((resolve) => {
          chooser = {
            contents, catalog, suggestions, general, query: "", items: [],
            finish(option) { chooser = null; render(); resolve(option); },
          };
          minimized = false;
          render();
          root.querySelector(".search")?.focus();
        });
      },
    };
    (document.body || document.documentElement).appendChild(host);
    panelHost = host;
    return api;
  })();

  let running = false;
  async function run(payload) {
    if (running) return;
    running = true;
    panel.show(payload);
    panel.status("Llenando la reserva…");
    const notify = (level, message) => {
      send({ type: "status", level, packageId: payload.packageId, message });
    };
    try {
      const notes = await fill(payload);
      if (notes.length) {
        panel.notes(reminder ? [...notes, reminder] : notes);
        notify("error", notes.join(" "));
      } else {
        const goodsLine = goodsChosen ? ` Mercancía: ${goodsChosen.split(" / ")[0].slice(0, 60)}.` : "";
        panel.status(`Lista.${goodsLine} ${reminder} Después presiona GUARDAR.`, "ok");
        notify("info", "Reserva llenada. Revísala y guarda en SolvedCargo.");
      }
    } catch (error) {
      panel.status(error.message || String(error), "error");
      notify("error", error.message || String(error));
    } finally {
      running = false;
    }
  }

  if (hasRuntime) {
    chrome.runtime.onMessage.addListener((message) => {
      if (retired) return;
      if (message?.type === "fill" && message.payload) run(message.payload);
    });
    // Pestaña recién abierta: mostrar el bulto pendiente para llenarlo después de iniciar sesión.
    send({ type: "getJob" }).then((response) => {
      if (response?.payload) panel.show(response.payload);
    });
  }

  // Para pruebas desde la consola.
  window.__perlaSolvedCargoRun = run;
  window.__perlaSplitName = splitName;
})();
