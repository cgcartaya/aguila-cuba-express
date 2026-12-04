// Dirección cubana: de una línea ("CALLE 164 ENTRE 5TA Y 17A NAUTICO LA HABANA") a los campos
// de SolvedCargo (calle, número, entre calle, y calle, reparto, apartamento, piso), sin repetir
// en el valor la palabra que ya dice la etiqueta ("ENTRE", "CALLE", "RPTO"…).
// Se carga antes de solvedcargo.js (ver manifest) y también se usa en las pruebas.
(() => {
  const STREET_TYPES = /^(CALLE|AVENIDA|AVE|AV|CARRETERA|CALZADA|CAMINO|PASAJE|PASEO|CALLEJON|AUTOPISTA)\b/;
  const plain = (value) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toUpperCase().replace(/\s+/g, " ").trim();

  // Quita la palabra de la etiqueta al principio del valor.
  const LABEL_PREFIX = {
    street: /^CALLE\.?\s+/,
    number: /^(#|NO\.?|NRO\.?|NUM\.?|NUMERO|N°)\s*/,
    between: /^(ENTRE|ENTTE|ENTE|E\/|E\.|CALLE)\s+/,
    and: /^(Y|CALLE)\s+/,
    neighborhood: /^(REPARTO|RPTO\.?|RPT\.?|REP\.?)\s*/,
    apartment: /^(APTO\.?|APARTAMENTO|APT\.?)\s*/,
    floor: /^PISO\s*/,
  };
  // keepName: el valor ya viene sin la etiqueta (se quitó al detectar el marcador), así que
  // no se recorta más ("Rpto. REPARTO NUEVO" → "REPARTO NUEVO").
  function cleanPart(field, value, keepName = false) {
    let text = plain(value).replace(/^[,.\s]+|[,.\s]+$/g, "");
    const prefix = LABEL_PREFIX[field];
    // "ENTRE CALLE 4" → "4": se recorta hasta dos veces.
    for (let i = 0; prefix && !keepName && i < 2; i++) text = text.replace(prefix, "").trim();
    return text;
  }

  const MARKERS = [
    ["number", /(?:^|\s)(#|NO\.|NRO\.?|NUM\.?|NUMERO)\s*/],
    ["between", /(?:^|\s)(ENTRE|ENTTE|ENTE|E\/)\s*/],
    ["neighborhood", /(?:^|\s)(REPARTO|RPTO\.?|RPT\.?)\s*/],
    ["apartment", /(?:^|\s)(APTO\.?|APARTAMENTO)\s+/],
    ["floor", /(?:^|\s)(PISO)\s+/],
  ];

  function stripPlaces(text, places) {
    let out = ` ${text} `;
    for (const place of places.map(plain).filter((p) => p.length > 2)) {
      out = out.replace(new RegExp(`[ ,]${place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[ ,])`, "g"), " ");
    }
    return out.replace(/\s+,/g, ",").replace(/,\s*,+/g, ",").replace(/\s+/g, " ").trim().replace(/^,|,$/g, "").trim();
  }

  function parseCubanAddress(address, { province = "", municipality = "" } = {}) {
    const result = { street: "", number: "", between: "", and: "", neighborhood: "", apartment: "", floor: "" };
    let text = plain(address).replace(/\bE\s*\/\s*/g, "E/ ").replace(/\s*,\s*/g, ", ");
    text = stripPlaces(text, [province, municipality, "CUBA"]);
    if (!text) return result;

    // Posición de cada marcador (el primero de cada tipo).
    const found = [];
    for (const [field, regex] of MARKERS) {
      const match = regex.exec(text);
      if (match) found.push({ field, start: match.index, end: match.index + match[0].length });
    }
    found.sort((a, b) => a.start - b.start);
    if (!found.length) { result.street = cleanPart("street", text.replace(/,.*$/, "")); return result; }

    const leftovers = [];
    const apartmentHints = [];
    result.street = cleanPart("street", text.slice(0, found[0].start).replace(/,\s*$/, ""));
    found.forEach((marker, index) => {
      const next = found[index + 1]?.start ?? text.length;
      const [segment, ...afterComma] = text.slice(marker.end, next).split(",");
      leftovers.push(...afterComma);
      const value = segment.trim();
      if (marker.field === "number") {
        const [number, ...rest] = value.split(" ");
        result.number = cleanPart("number", number, true);
        // Lo que sigue al número ("ALTOS", "BAJOS", "APTO 3") es el apartamento.
        if (rest.length) apartmentHints.push(rest.join(" "));
      } else if (marker.field === "between") {
        const [first, ...second] = value.split(/\s+Y\s+/);
        result.between = cleanPart("between", first);
        if (second.length) {
          const words = second.join(" Y ").split(" ");
          const take = STREET_TYPES.test(words[0]) && words.length > 1 ? 2 : 1;
          result.and = cleanPart("and", words.slice(0, take).join(" "));
          if (words.length > take) leftovers.push(words.slice(take).join(" "));
        }
      } else if (marker.field === "apartment" || marker.field === "floor") {
        const [first, ...rest] = value.split(" ");
        result[marker.field] = cleanPart(marker.field, first, true);
        if (rest.length) leftovers.push(rest.join(" "));
      } else {
        result[marker.field] = cleanPart(marker.field, value, true);
      }
    });
    // Lo que sobra (p. ej. "NAUTICO" después de "Y 17A", o "ALTOS") va al reparto si no hay.
    const hint = apartmentHints.map((part) => part.trim()).filter(Boolean).join(" ");
    if (hint && !result.apartment) result.apartment = cleanPart("apartment", hint);
    // Solo el primer trozo: lo que viene después de una coma suelen ser lugares (municipio…).
    const extra = leftovers.map((part) => part.trim()).filter(Boolean)[0] || "";
    if (extra) {
      if (!result.neighborhood) result.neighborhood = cleanPart("neighborhood", extra);
      else if (!result.apartment) result.apartment = cleanPart("apartment", extra);
    }
    return result;
  }

  const api = { parseCubanAddress, cleanPart };
  if (typeof window !== "undefined") window.__perlaAddress = api;
  if (typeof module !== "undefined") module.exports = api;
})();
