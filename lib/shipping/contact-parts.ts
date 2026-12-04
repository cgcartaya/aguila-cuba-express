// Separar y limpiar nombre y dirección cubanos (misma lógica que la extensión de SolvedCargo,
// extensions/solvedcargo/address.js y splitName en solvedcargo.js).

export type NamePartsValue = { first?: string; middle?: string; last?: string; second_last?: string };
export type AddressPartsValue = {
  street?: string; number?: string; between?: string; and?: string;
  neighborhood?: string; apartment?: string; floor?: string;
};

const STREET_TYPES = /^(CALLE|AVENIDA|AVE|AV|CARRETERA|CALZADA|CAMINO|PASAJE|PASEO|CALLEJON|AUTOPISTA)\b/;
const plain = (value?: string | null) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toUpperCase().replace(/\s+/g, " ").trim();

const LABEL_PREFIX: Record<keyof AddressPartsValue, RegExp> = {
  street: /^CALLE\.?\s+/,
  number: /^(#|NO\.?|NRO\.?|NUM\.?|NUMERO|N°)\s*/,
  between: /^(ENTRE|ENTTE|ENTE|E\/|E\.|CALLE)\s+/,
  and: /^(Y|CALLE)\s+/,
  neighborhood: /^(REPARTO|RPTO\.?|RPT\.?|REP\.?)\s*/,
  apartment: /^(APTO\.?|APARTAMENTO|APT\.?)\s*/,
  floor: /^PISO\s*/,
};

/** Quita del valor la palabra que ya dice su etiqueta ("ENTRE 4" → "4"). */
export function cleanAddressPart(field: keyof AddressPartsValue, value?: string | null, keepName = false) {
  let text = plain(value).replace(/^[,.\s]+|[,.\s]+$/g, "");
  for (let i = 0; !keepName && i < 2; i++) text = text.replace(LABEL_PREFIX[field], "").trim();
  return text;
}

/** "CALLE 164 # 5 e/ 5TA y 17A, Apto. 2, Piso 3, Rpto. NAUTICO" */
export function composeAddressParts(parts: AddressPartsValue) {
  const street = plain(parts.street);
  if (!street) return "";
  const part = (field: keyof AddressPartsValue) => cleanAddressPart(field, parts[field]);
  let text = STREET_TYPES.test(street) ? street : `CALLE ${street}`;
  if (part("number")) text += ` # ${part("number")}`;
  if (part("between")) text += ` e/ ${part("between")}${part("and") ? ` y ${part("and")}` : ""}`;
  if (part("apartment")) text += `, Apto. ${part("apartment")}`;
  if (part("floor")) text += `, Piso ${part("floor")}`;
  if (part("neighborhood")) text += `, Rpto. ${part("neighborhood")}`;
  return text;
}

const PARTICLES = new Set(["DE", "DEL", "LA", "LAS", "LOS", "Y", "SAN", "SANTA"]);
/** "MARIA DE LOS ANGELES AMADOR GARCIA" → MARIA / DE LOS ANGELES / AMADOR / GARCIA. */
export function splitFullName(full?: string | null): NamePartsValue {
  const tokens = plain(full).split(" ").filter(Boolean);
  const takeSurname = () => {
    if (!tokens.length) return "";
    const parts = [tokens.pop() as string];
    while (tokens.length > 1 && PARTICLES.has(tokens[tokens.length - 1])) parts.unshift(tokens.pop() as string);
    return parts.join(" ");
  };
  if (tokens.length <= 1) return { first: tokens[0] ?? "" };
  if (tokens.length === 2) return { first: tokens[0], last: tokens[1] };
  const secondLast = takeSurname();
  const last = tokens.length > 1 ? takeSurname() : "";
  const [first = "", ...rest] = tokens;
  return last ? { first, middle: rest.join(" "), last, second_last: secondLast } : { first, last: secondLast };
}

const MARKERS: [keyof AddressPartsValue, RegExp][] = [
  ["number", /(?:^|\s)(#|NO\.|NRO\.?|NUM\.?|NUMERO)\s*/],
  ["between", /(?:^|\s)(ENTRE|ENTTE|ENTE|E\/)\s*/],
  ["neighborhood", /(?:^|\s)(REPARTO|RPTO\.?|RPT\.?)\s*/],
  ["apartment", /(?:^|\s)(APTO\.?|APARTAMENTO)\s+/],
  ["floor", /(?:^|\s)(PISO)\s+/],
];

function stripPlaces(text: string, places: string[]) {
  let out = ` ${text} `;
  for (const place of places.map(plain).filter(p => p.length > 2)) {
    out = out.replace(new RegExp(`[ ,]${place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[ ,])`, "g"), " ");
  }
  return out.replace(/\s+,/g, ",").replace(/,\s*,+/g, ",").replace(/\s+/g, " ").trim().replace(/^,|,$/g, "").trim();
}

/** Dirección de una línea → partes. Quita provincia, municipio y "CUBA" (tienen su propio campo). */
export function parseCubanAddress(address?: string | null, places: { province?: string | null; municipality?: string | null } = {}) {
  const result: Required<AddressPartsValue> = { street: "", number: "", between: "", and: "", neighborhood: "", apartment: "", floor: "" };
  let text = plain(address).replace(/\bE\s*\/\s*/g, "E/ ").replace(/\s*,\s*/g, ", ");
  text = stripPlaces(text, [places.province ?? "", places.municipality ?? "", "CUBA"]);
  if (!text) return result;

  const found: { field: keyof AddressPartsValue; start: number; end: number }[] = [];
  for (const [field, regex] of MARKERS) {
    const match = regex.exec(text);
    if (match) found.push({ field, start: match.index, end: match.index + match[0].length });
  }
  found.sort((a, b) => a.start - b.start);
  if (!found.length) { result.street = cleanAddressPart("street", text.replace(/,.*$/, "")); return result; }

  const leftovers: string[] = [];
  const apartmentHints: string[] = [];
  result.street = cleanAddressPart("street", text.slice(0, found[0].start).replace(/,\s*$/, ""));
  found.forEach((marker, index) => {
    const next = found[index + 1]?.start ?? text.length;
    const [segment, ...afterComma] = text.slice(marker.end, next).split(",");
    leftovers.push(...afterComma);
    const value = segment.trim();
    if (marker.field === "number") {
      const [number, ...rest] = value.split(" ");
      result.number = cleanAddressPart("number", number, true);
      if (rest.length) apartmentHints.push(rest.join(" "));
    } else if (marker.field === "between") {
      const [first, ...second] = value.split(/\s+Y\s+/);
      result.between = cleanAddressPart("between", first);
      if (second.length) {
        const words = second.join(" Y ").split(" ");
        const take = STREET_TYPES.test(words[0]) && words.length > 1 ? 2 : 1;
        result.and = cleanAddressPart("and", words.slice(0, take).join(" "));
        if (words.length > take) leftovers.push(words.slice(take).join(" "));
      }
    } else if (marker.field === "apartment" || marker.field === "floor") {
      const [first, ...rest] = value.split(" ");
      result[marker.field] = cleanAddressPart(marker.field, first, true);
      if (rest.length) leftovers.push(rest.join(" "));
    } else {
      result[marker.field] = cleanAddressPart(marker.field, value, true);
    }
  });
  const hint = apartmentHints.map(part => part.trim()).filter(Boolean).join(" ");
  if (hint && !result.apartment) result.apartment = cleanAddressPart("apartment", hint);
  const extra = leftovers.map(part => part.trim()).filter(Boolean)[0] || "";
  if (extra) {
    if (!result.neighborhood) result.neighborhood = cleanAddressPart("neighborhood", extra);
    else if (!result.apartment) result.apartment = cleanAddressPart("apartment", extra);
  }
  return result;
}
