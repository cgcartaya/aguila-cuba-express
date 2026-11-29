import { customsCatalogData } from "./customs-catalog-data";

const categories = [
  "", "Miscelánea", "Fotografía y cine", "Hogar y ferretería", "Electrodomésticos",
  "Informática y comunicaciones", "Instrumentos musicales", "Mobiliario",
  "Vehículos y piezas", "Deportes y juguetes", "Materiales de construcción", "Herramientas",
];

function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

const aliases: Record<string, string> = {
  "5-11": "celular móvil smartphone iphone",
  "5-1-3": "tablet tableta ipad",
  "5-1-2": "laptop portátil computadora laptop",
  "1-peso": "ropa calzado comida alimentos aseo perfumería",
  "9-21": "dron drone",
};

const notes: Record<string, string> = {
  "9-21": "Requiere autorización previa del IACC",
  "9-22": "Requiere autorización previa del IACC",
  "5-14": "Requiere autorización previa del MINCOM",
  "5-15": "Requiere autorización previa del MINCOM",
  "5-17": "Requiere autorización del MINCOM",
  "5-18": "Requiere autorización del MINCOM",
};

const catalog = customsCatalogData.map(([id, name, reference, unit]) => ({
  id, name, reference, unit, note: notes[id],
  category: categories[Number(id.split("-")[0])],
  search: normalizeSearch(`${name} ${aliases[id] ?? ""} ${name.startsWith("Televisores") ? "TV televisor" : ""}`),
}));

export function searchCustomsCatalog(query: string) {
  const terms = normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
  return catalog.filter(item => terms.every(term => item.search.includes(term)));
}

export type CustomsCatalogArticle = (typeof catalog)[number];
